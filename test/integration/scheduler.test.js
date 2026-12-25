/**
 * /remind, /cron, /jobs, /cancel end to end: the real router and the real
 * bare-agent Scheduler under controlled time (mock setInterval + Date). No
 * hand-built job objects and no scheduler stub — stubs are how the broken
 * scheduler wiring stayed hidden.
 */

const { describe, it, afterEach, mock } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createTestEnv, mockPlatform, mockLLM, mockToolProvider, msg } = require('../helpers/setup');
const { PinManager, hashPin } = require('../../src/security/pin');
const { PendingRegistry } = require('../../src/bot/pending');
const { TOOLS } = require('../../src/tools/definitions');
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
  router.registerPlatform('beeper', beeper);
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

describe('tool-round limit', () => {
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
