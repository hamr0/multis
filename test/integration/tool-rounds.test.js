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

function boot({ security = {}, provider = scriptedProvider(), fileless = false, reuse } = {}) {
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
  const router = createMessageRouter(env.config, {
    provider, tools, toolsConfig: {}, runtimePlatform: 'linux', governanceFile: GOV, fileless,
    // Fileless keeps no budget file of its own; a cost cap needs one to span runs.
    budgetFile: fileless ? path.join(env.tmpDir, 'budget.json') : undefined,
    memoryBaseDir: env.memoryBaseDir,
    indexer: { search: async () => [], recallMemory: async () => [], recentMemory: async () => [], rememberEpisode: async () => ({}), promotionSweep: async () => 0 },
  });
  const telegram = mockPlatform();
  router.registerPlatform('telegram', telegram);
  // The owner's Telegram DM: chatId === owner_id, where halt notices are routed.
  const say = (text, overrides) => router(msg(text, { chatId: 'user1', ...overrides }), telegram);
  return { router, telegram, say, ran };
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

  for (const fileless of [false, true]) {
    it(`accumulates across questions (${fileless ? 'fileless' : 'budget file'})`, async () => {
      const { say, telegram, ran } = boot(capped({ fileless }));
      await say('/ask tools:1'); // $2
      assert.strictEqual(ran.length, 1);
      await say('/ask tools:1'); // first round takes spend to $3
      await say('/ask tools:1');
      assert.strictEqual(ran.length, 1);
      assert.match(texts(telegram).at(-1), SPENT);
      assert.ok(!texts(telegram).some((t) => /halt:/.test(t)), texts(telegram).join(' | '));
    });
  }

  it('survives a restart, and a deleted budget file is rebuilt from the audit log', async () => {
    const first = boot(capped());
    await first.say('/ask tools:2'); // $3
    const second = boot(capped({ reuse: true }));
    await second.say('/ask tools:1');
    assert.deepStrictEqual(second.ran, []);
    fs.rmSync(path.join(env.tmpDir, '.multis', 'run', 'budget.json'));
    const third = boot(capped({ reuse: true }));
    await third.say('/ask tools:1');
    assert.deepStrictEqual(third.ran, []);
    assert.match(texts(third.telegram).at(-1), SPENT);
  });
});
