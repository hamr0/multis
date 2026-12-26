/**
 * llm.max_tool_rounds is a per-question cap, the cost cap is not.
 *
 * multis used to build one bareguard Gate per process, so tool-round counts and a
 * halted gate outlived the question that caused them: after 5 tool calls in total,
 * no tool worked again until restart. Everything here goes through the real router
 * and real bareguard Gates; only the shell effect is recorded.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createMessageRouter } = require('../../src/bot/handlers');
const { createTestEnv, mockPlatform, msg } = require('../helpers/setup');
const { hashPin } = require('../../src/security/pin');
const { TOOLS } = require('../../src/tools/definitions');

const PIN = '1234';
const GOV = { commands: { allowlist: ['echo'], denylist: ['rm'] }, paths: { allowed: [require('os').tmpdir()], denied: [] } };
let env = null;
afterEach(() => { env?.cleanup(); env = null; });

/**
 * A model scripted by the question itself: "tools:N" calls exec N times (one per
 * round) then answers; "destroy" asks for one destructive command; a goal holding
 * PLANME gets a plan whose steps are the ";"-separated rest.
 */
function scriptedProvider({ costUsd, delay } = {}) {
  let n = 0;
  return {
    generate: async (messages) => {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      const lastUser = messages.map((m) => m.role).lastIndexOf('user');
      const question = String(messages[lastUser].content);
      const done = messages.slice(lastUser).filter((m) => m.role === 'tool').length;
      const reply = (extra) => ({ text: '', toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, ...(costUsd != null && { costUsd }), ...extra });
      const exec = (command) => reply({ toolCalls: [{ id: `t${++n}`, name: 'exec', arguments: { command } }] });
      const plan = question.match(/PLANME (.+)/);
      if (plan) return reply({ text: JSON.stringify(plan[1].split(';').map((action, i) => ({ id: `s${i}`, action, dependsOn: [] }))) });
      if (question === 'destroy' && !done) return exec('rm /tmp/multis-rounds-victim');
      const [, tag, want] = question.match(/(\w*)tools:(\d+)/) || [null, '', 0];
      if (done < Number(want)) return exec(`echo ${tag || 't'}-${done}`);
      return reply({ text: `answered ${question}` });
    },
  };
}

function boot({ security = {}, provider = scriptedProvider(), fileless = false, reuse, extraTools = [] } = {}) {
  if (!reuse) {
    env = createTestEnv({
      allowed_users: ['user1'], owner_id: 'user1',
      llm: { provider: 'mock', apiKey: 'test', max_tool_rounds: 5 },
    });
  }
  env.config.security = { pin_hash: hashPin(PIN), ...security };
  const ran = [];
  const tools = TOOLS.filter((t) => t.name === 'exec')
    .map((t) => ({ ...t, execute: async ({ command }) => { ran.push(command); return `ran: ${command}`; } }));
  const episodes = [];
  const router = createMessageRouter(env.config, {
    provider, tools: [...tools, ...extraTools], toolsConfig: {}, runtimePlatform: 'linux', governanceFile: GOV, fileless,
    // Fileless keeps no budget file of its own; a cost cap needs one to span runs.
    budgetFile: fileless ? path.join(env.tmpDir, 'budget.json') : undefined,
    memoryBaseDir: env.memoryBaseDir,
    indexer: { search: async () => [], recallMemory: async () => [], recentMemory: async () => [], rememberEpisode: async (scope, body) => { episodes.push([scope, body]); return {}; }, promotionSweep: async () => 0 },
  });
  const telegram = mockPlatform();
  router.registerPlatform('telegram', telegram);
  // The owner's Telegram DM: chatId === owner_id, where halt notices are routed.
  const say = (text, overrides) => router(msg(text, { chatId: 'user1', ...overrides }), telegram);
  return { router, telegram, say, ran, episodes };
}

const texts = (platform) => platform.sent.map((m) => m.text);
const STOPPED = /too many tool steps \(limit 5 steps\)/;
const gateLog = () => path.join(env.tmpDir, '.multis', 'logs', 'gate.jsonl');
const auditLines = () => fs.readFileSync(gateLog(), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

describe('max_tool_rounds is per question', () => {
  it('every /ask starts with the full limit', async () => {
    const { say, telegram, ran } = boot();
    for (let i = 0; i < 4; i++) await say('/ask tools:5');
    assert.strictEqual(ran.length, 20);
    assert.deepStrictEqual(texts(telegram), Array(4).fill('answered tools:5'));
  });

  it('one question stops at exactly the limit, says so once, and the next one works', async () => {
    const { say, telegram, ran } = boot();
    await say('/ask tools:20');
    assert.strictEqual(ran.length, 5);
    assert.strictEqual(telegram.sent.length, 1, texts(telegram).join(' | '));
    assert.match(texts(telegram)[0], STOPPED);
    await say('/ask tools:3');
    assert.strictEqual(ran.length, 8);
    assert.strictEqual(texts(telegram).at(-1), 'answered tools:3');
  });

  it('from another chat: the notice goes to the owner DM, that chat gets a short note, no raw error', async () => {
    const { say, telegram } = boot();
    await say('/ask tools:20', { chatId: 'group' });
    assert.match(telegram.lastTo('user1').text, STOPPED);
    assert.strictEqual(telegram.lastTo('group').text, '(stopped early — a run limit was reached)');
    assert.strictEqual(telegram.sent.length, 2, texts(telegram).join(' | '));
  });

  it('a whole /plan shares one limit, stops the plan, and the next run works', async () => {
    const { say, telegram, ran } = boot();
    await say('/plan PLANME tools:2;tools:2;tools:2;tools:1');
    assert.strictEqual(ran.length, 5);
    assert.strictEqual(texts(telegram).at(-1), 'Plan stopped at step 3 of 4.');
    assert.strictEqual(texts(telegram).filter((t) => STOPPED.test(t)).length, 1);
    assert.ok(!texts(telegram).some((t) => /halt:|Plan complete/.test(t)), texts(telegram).join(' | '));
    await say('/plan PLANME tools:2;tools:2');
    assert.strictEqual(ran.length, 9);
    assert.strictEqual(texts(telegram).at(-1), 'Plan complete.');
  });

  it('concurrent questions neither share a count nor halt each other', async () => {
    const { say, telegram, ran } = boot({ provider: scriptedProvider({ delay: 5 }) });
    await Promise.all([
      say('/ask longtools:20'),
      say('/ask shorttools:5', { chatId: 'B' }),
    ]);
    assert.strictEqual(ran.filter((c) => c.startsWith('echo long-')).length, 5);
    assert.strictEqual(ran.filter((c) => c.startsWith('echo short-')).length, 5);
    assert.strictEqual(telegram.lastTo('B').text, 'answered shorttools:5');
    assert.match(telegram.lastTo('user1').text, STOPPED);
    assert.strictEqual(telegram.sent.length, 2, texts(telegram).join(' | '));
  });

  it('slash verbs are not capped, and work after a capped question', async () => {
    const { say, telegram } = boot();
    await say('/ask tools:20');
    for (let i = 0; i < 8; i++) await say(`/exec echo slash-${i}`);
    assert.deepStrictEqual(texts(telegram).slice(1).map((t) => t.trim()), Array.from({ length: 8 }, (_, i) => `slash-${i}`));
  });

  it('a PIN still completes a parked action after its run and a later capped run', async () => {
    const { say, telegram, ran } = boot();
    await say('/ask destroy');
    assert.match(texts(telegram).at(-1), /needs your PIN/);
    assert.deepStrictEqual(ran, []);
    await say('/ask tools:20', { chatId: 'other' });
    await say(PIN);
    assert.strictEqual(ran.at(-1), 'rm /tmp/multis-rounds-victim');
    assert.match(texts(telegram).at(-1), /PIN accepted/);
  });

  it('all runs append to one gate.jsonl, whole lines, nothing lost', async () => {
    const { say, ran } = boot({ provider: scriptedProvider({ delay: 2 }) });
    await Promise.all(['A', 'B', 'C'].map((chatId) => say('/ask tools:4', { chatId })));
    await say('/ask tools:4');
    const lines = auditLines(); // throws on a torn or interleaved line
    const toolRecords = lines.filter((l) => l.phase === 'record' && l.action?.type === 'bash');
    assert.strictEqual(toolRecords.length, ran.length);
    assert.strictEqual(ran.length, 16);
    assert.strictEqual(new Set(toolRecords.map((l) => l.run_id)).size, 4);
  });

  it('a new budget file does not start a question already at the tool limit', async () => {
    const first = boot();
    await first.say('/ask tools:5');
    await first.say('/ask tools:5');
    // The owner now sets a cost cap: there is no budget.json yet, but gate.jsonl is full.
    const { say, ran } = boot({ security: { max_cost_per_run: 1000 }, reuse: true });
    await say('/ask tools:5');
    assert.strictEqual(ran.length, 5);
  });
});

// max_cost_per_run is NOT per question: it accumulates across runs (and, with a
// budget file, across restarts). Each LLM round costs $1, the cap is $2.50.
describe('the cost cap still spans every question', () => {
  const capped = (extra) => ({ security: { max_cost_per_run: 2.5 }, provider: scriptedProvider({ costUsd: 1 }), ...extra });
  const SPENT = /Stopped — budget\.maxCostUsd/;
  const REACHED = /^Spending limit reached/;

  for (const fileless of [false, true]) {
    it(`accumulates across questions (${fileless ? 'fileless' : 'budget file'})`, async () => {
      const { say, telegram, ran } = boot(capped({ fileless }));
      await say('/ask tools:1'); // $2
      assert.strictEqual(ran.length, 1);
      await say('/ask tools:1'); // first round takes spend to $3
      assert.match(texts(telegram).at(-1), SPENT); // the gate's notice, mid-question
      await say('/ask tools:1');
      assert.strictEqual(ran.length, 1);
      assert.match(texts(telegram).at(-1), REACHED); // no model call at all
      assert.ok(!texts(telegram).some((t) => /halt:/.test(t)), texts(telegram).join(' | '));
    });
  }

  it('survives a restart, and a deleted budget file is rebuilt from the audit log', async () => {
    const first = boot(capped());
    await first.say('/ask tools:2'); // $3
    const second = boot(capped({ reuse: true }));
    await second.say('/ask tools:1');
    assert.deepStrictEqual(second.ran, []);
    assert.match(texts(second.telegram).at(-1), REACHED);
    fs.rmSync(path.join(env.tmpDir, '.multis', 'run', 'budget.json'));
    const third = boot(capped({ reuse: true }));
    await third.say('/ask tools:1');
    assert.deepStrictEqual(third.ran, []);
    assert.match(texts(third.telegram).at(-1), REACHED);
  });
});

// A spent cap stops chat too, not only tools. Cap $2.50, each model call $1.
describe('a spent cost cap stops chat', () => {
  const HANDOFF = "Thanks for your patience — I've reached my limit here for now and have flagged a human to follow up with you.";
  const OWNER_REPLY = 'Spending limit reached ($3.00 spent, limit $2.50). To lift it, in this order: stop multis (multis stop), raise security.max_cost_per_run in ~/.multis/config.json above the amount spent, delete ~/.multis/run/budget.json, then start it again (multis start).';
  const LEAK = /\$|budget|maxCost|spen[dt]|limit \$/i;

  /** boot() with a capped, call-counting model; `spend()` takes the total to $3 with three owner texts. */
  function capped(opts = {}) {
    const script = opts.provider || scriptedProvider({ costUsd: 1 });
    const provider = { calls: 0, generate: async (...a) => { provider.calls++; return script.generate(...a); } };
    const t = boot({ security: { max_cost_per_run: 2.5 }, ...opts, provider });
    const spend = async () => { for (let i = 0; i < 3; i++) await t.say(`/ask hi ${i}`); };
    return { ...t, provider, spend };
  }
  const beeperPlatform = (router) => {
    const beeper = { ...mockPlatform(), getAdminChatIds: () => ['bp-self'] };
    router.registerPlatform('beeper', beeper);
    return beeper;
  };
  const contact = (router, beeper, text, chatId, routeAs = 'business') =>
    router(msg(text, { platform: 'beeper', chatId, senderId: `${chatId}-sender`, routeAs }), beeper);
  const appAudit = (action) => fs.readFileSync(path.join(env.tmpDir, '.multis', 'logs', 'audit.log'), 'utf8')
    .trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.action === action);

  it('the owner is told how to lift it, no model call is made, and the message is kept', async () => {
    const { say, spend, telegram, provider, episodes } = capped();
    await spend();
    assert.strictEqual(provider.calls, 3);
    await say('/ask one more');
    assert.strictEqual(provider.calls, 3);
    assert.strictEqual(texts(telegram).at(-1), OWNER_REPLY);
    assert.ok(episodes.at(-1)[1].startsWith('User: one more'), episodes.at(-1)[1]);
  });

  /**
   * Carry out the unlock steps in the order the given text puts them, with a message arriving
   * before each next step (the worst moment) while the bot is running. Returns the reply to the
   * first message after the last step.
   */
  async function followSteps(text) {
    const budgetFile = path.join(env.tmpDir, '.multis', 'run', 'budget.json');
    let cap = 2.5;
    let running = capped({ reuse: true }); // the capped bot that printed the text
    const steps = [
      [/multis stop/, () => { running = null; }],
      [/raise/, () => { cap = 10; }],
      [/delete (~\/\.multis\/run\/budget\.json|that file)/, () => fs.rmSync(budgetFile, { force: true })],
      // "restart" is one step that both stops and starts.
      [/multis start|restart/, () => { running = capped({ reuse: true, security: { max_cost_per_run: cap } }); }],
    ].map(([re, run]) => ({ at: text.search(re), run })).filter((x) => x.at >= 0).sort((x, y) => x.at - y.at);
    for (const step of steps) {
      step.run();
      if (running) await running.say('/ask between steps');
    }
    running.telegram.sent.length = 0;
    await running.say('/ask again');
    return texts(running.telegram).at(-1);
  }

  it('the steps in that reply work even if a message arrives between them', async () => {
    const first = capped();
    await first.spend();
    await first.say('/ask one more');
    assert.strictEqual(await followSteps(texts(first.telegram).at(-1)), 'answered again');
  });

  it('the steps in the customer guide work the same way', async () => {
    const first = capped();
    await first.spend();
    const guide = fs.readFileSync(path.join(__dirname, '../../docs/01-product/customer-guide.md'), 'utf8');
    const line = guide.split('\n').find((l) => l.startsWith('- **Cost cap:**'));
    assert.strictEqual(await followSteps(line.slice(line.indexOf('To lift it'))), 'answered again');
  });

  it('raising the cap alone does not lift it: the old cap is kept in budget.json', async () => {
    const first = capped();
    await first.spend();
    const restarted = capped({ reuse: true, security: { max_cost_per_run: 10 } });
    await restarted.say('/ask again');
    assert.strictEqual(restarted.provider.calls, 0);
  });

  for (const telegramToo of [true, false]) {
    it(`a contact gets the hand-off line once, a human is told, then silence (${telegramToo ? 'Telegram + Beeper' : 'Beeper only'})`, async () => {
      const t = capped();
      await t.spend();
      const router = telegramToo ? t.router : capped({ reuse: true }).router;
      const beeper = beeperPlatform(router);
      const chat = telegramToo ? 'cust-a' : 'cust-b';
      const tgBefore = t.telegram.sent.length;
      await contact(router, beeper, 'refund please', chat);
      await contact(router, beeper, 'hello?', chat);

      assert.deepStrictEqual(beeper.sent.filter((m) => m.chatId === chat).map((m) => m.text), [HANDOFF]);
      const notes = [...beeper.sent.filter((m) => m.chatId === 'bp-self'), ...t.telegram.sent.slice(tgBefore)];
      assert.strictEqual(notes.length, telegramToo ? 2 : 1, JSON.stringify(notes));
      for (const n of notes) assert.match(n.text, new RegExp(`^\\[Spending limit\\] ${chat} `));
      assert.strictEqual(appAudit('spend_cap').filter((l) => l.chatId === chat).length, 1);
      assert.strictEqual(t.provider.calls, 3);
    });
  }

  it("a contact's messages are still stored, and the configured hand-off text is used", async () => {
    const t = capped();
    env.config.business = { rate_limit_message: 'A person will reply soon.' };
    await t.spend();
    const beeper = beeperPlatform(t.router);
    const before = t.episodes.length;
    await contact(t.router, beeper, 'first', 'cust-c', 'personal');
    await contact(t.router, beeper, 'second', 'cust-c', 'personal');
    assert.deepStrictEqual(beeper.sent.filter((m) => m.chatId === 'cust-c').map((m) => m.text), ['A person will reply soon.']);
    assert.deepStrictEqual(t.episodes.slice(before), [['user:cust-c', 'User: first'], ['user:cust-c', 'User: second']]);
  });

  it('a cap crossed in the middle of a question makes no further model call', async () => {
    const { say, provider, ran } = capped();
    await say('/ask tools:5');
    assert.strictEqual(provider.calls, 3);
    assert.strictEqual(ran.length, 2, 'the Gate halted the third tool call');
  });

  it('a /plan whose spend runs out between steps says why and stops', async () => {
    const { say, telegram, provider } = capped();
    // The planner call is not metered; each step is one $1 model call.
    await say('/plan PLANME a;b;c;d;e');
    assert.strictEqual(provider.calls, 4);
    assert.deepStrictEqual(texts(telegram).slice(-2), [OWNER_REPLY, 'Plan stopped at step 4 of 5.']);
  });

  it("a contact whose own question crosses the cap at a tool call is handed off, and a human is told (Beeper only)", async () => {
    const escalate = TOOLS.find((t) => t.name === 'escalate');
    const provider = { generate: async (messages) => ({
      text: '', usage: { inputTokens: 1, outputTokens: 1 }, costUsd: 3,
      toolCalls: messages.some((m) => m.role === 'tool') ? [] : [{ id: 'e1', name: 'escalate', arguments: { reason: 'refund' } }],
    }) };
    const t = capped({ provider, extraTools: [escalate] });
    const beeper = { ...mockPlatform(), getAdminChatIds: () => ['bp-self'] };
    const episodes = [];
    // Beeper only: a router with no Telegram registered.
    const router = createMessageRouter(env.config, {
      provider, tools: [escalate], toolsConfig: {}, runtimePlatform: 'linux', governanceFile: GOV, memoryBaseDir: env.memoryBaseDir,
      indexer: { search: async () => [], recallMemory: async () => [], recentMemory: async () => [], rememberEpisode: async (scope, body) => { episodes.push(body); return {}; }, promotionSweep: async () => 0 },
    });
    router.registerPlatform('beeper', beeper);
    await contact(router, beeper, 'refund please', 'cust-d');
    assert.deepStrictEqual(beeper.sent.map((m) => [m.chatId, m.text.split(' ')[0]]), [['cust-d', 'Thanks'], ['bp-self', '[Spending']]);
    assert.strictEqual(beeper.sent[0].text, HANDOFF);
    assert.ok(!beeper.sent.some((m) => m.chatId === 'cust-d' && LEAK.test(m.text)));
    assert.deepStrictEqual(episodes, ['User: refund please']);
    assert.strictEqual(t.telegram.sent.length, 0);
  });

  /** A model that only ever calls a tool it was not offered, for 40 rounds. No policy runs for it. */
  const unoffered = () => {
    let n = 0;
    return { generate: async () => {
      n++;
      return {
        text: n < 40 ? '' : 'finally', usage: { inputTokens: 1, outputTokens: 1 }, costUsd: 1,
        toolCalls: n < 40 ? [{ id: `u${n}`, name: 'no_such_tool', arguments: { n } }] : [],
      };
    } };
  };

  for (const context_budget of [24000, 0]) {
    it(`calls to an unoffered tool stop at the cap: owner (context_budget ${context_budget})`, async () => {
      const t = capped({ provider: unoffered() });
      env.config.memory = { ...env.config.memory, context_budget };
      await t.say('/ask go');
      assert.strictEqual(t.provider.calls, 3);
      assert.deepStrictEqual(texts(t.telegram), [OWNER_REPLY]);
      assert.strictEqual(appAudit('spend_cap').length, 1);
    });
  }

  it('calls to an unoffered tool stop at the cap: contact gets the hand-off once, message kept', async () => {
    const t = capped({ provider: unoffered() });
    const beeper = beeperPlatform(t.router);
    await contact(t.router, beeper, 'refund please', 'cust-e');
    await contact(t.router, beeper, 'hello?', 'cust-e');
    assert.strictEqual(t.provider.calls, 3);
    assert.deepStrictEqual(beeper.sent.filter((m) => m.chatId === 'cust-e').map((m) => m.text), [HANDOFF]);
    const notes = [...beeper.sent.filter((m) => m.chatId === 'bp-self'), ...t.telegram.sent];
    assert.strictEqual(notes.length, 2, JSON.stringify(notes));
    for (const n of notes) assert.match(n.text, /^\[Spending limit\] cust-e /);
    assert.deepStrictEqual(t.episodes, [['user:cust-e', 'User: refund please'], ['user:cust-e', 'User: hello?']]);
  });

  it('calls to an unoffered tool stop a /plan with its reason', async () => {
    const script = unoffered();
    const provider = { generate: async (messages, ...rest) => {
      if (String(messages.at(-1).content).includes('PLANME')) return scriptedProvider({ costUsd: 1 }).generate(messages, ...rest);
      return script.generate(messages, ...rest);
    } };
    const t = capped({ provider });
    await t.say('/plan PLANME a;b');
    assert.strictEqual(t.provider.calls, 4); // the plan, then three rounds of step 1
    assert.deepStrictEqual(texts(t.telegram).slice(-2), [OWNER_REPLY, 'Plan stopped at step 1 of 2.']);
  });

  it('the owner asking from a group gets one notice with figures, in their own chat only', async () => {
    const t = capped();
    await t.say('/ask tools:5', { chatId: 'group' });
    assert.deepStrictEqual(t.telegram.sent.map((m) => m.chatId), ['user1', 'group']);
    assert.match(t.telegram.sent[0].text, /Stopped — budget\.maxCostUsd/);
    assert.strictEqual(t.telegram.sent[1].text, '(stopped early — a run limit was reached)');
  });

  it('a text answer in the round that crosses the cap is still delivered', async () => {
    const t = capped();
    await t.say('/ask one');
    await t.say('/ask two');
    await t.say('/ask three'); // takes spend from $2 to $3
    assert.strictEqual(texts(t.telegram).at(-1), 'answered three');
  });

  it('a Beeper-only owner still gets the halt notice in their own chat', async () => {
    const t = capped();
    const beeper = mockPlatform();
    const router = createMessageRouter(env.config, {
      provider: scriptedProvider({ costUsd: 1 }), toolsConfig: {},
      tools: TOOLS.filter((x) => x.name === 'exec').map((x) => ({ ...x, execute: async () => 'ran' })), runtimePlatform: 'linux', governanceFile: GOV, memoryBaseDir: env.memoryBaseDir,
      indexer: { search: async () => [], recallMemory: async () => [], recentMemory: async () => [], rememberEpisode: async () => ({}), promotionSweep: async () => 0 },
    });
    router.registerPlatform('beeper', beeper);
    await router(msg('/ask tools:5', { platform: 'beeper', chatId: 'bp-self', senderId: 'me', isSelf: true, isPersonalChat: true }), beeper);
    assert.deepStrictEqual(beeper.sent.map((m) => m.chatId), ['bp-self']);
    assert.match(beeper.sent[0].text, /Stopped — budget\.maxCostUsd/);
    assert.strictEqual(t.telegram.sent.length, 0);
  });
});
