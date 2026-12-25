/**
 * A real LibreOffice-made DOCX (contacts upload these) through the installed
 * litectx + mammoth: it ingests as chunks and is searchable. Also pins the empty
 * store: litectx 0.41+ creates the db on the first write, so /docs runs without one.
 *
 * Own file on purpose: src/context holds a process-wide singleton.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { createMessageRouter } = require('../../src/bot/handlers');
const { createTestEnv, mockPlatform, mockLLM, msg } = require('../helpers/setup');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'sample.docx');

describe('DOCX ingest on an empty store', () => {
  let env, context, platform, router;

  before(async () => {
    env = createTestEnv({ allowed_users: ['user1'], owner_id: 'user1' });
    context = require('../../src/context');
    await context.init({ documents: {} });
    platform = mockPlatform();
    router = createMessageRouter(env.config, { llm: mockLLM(), indexer: context, fileless: true, memoryBaseDir: env.memoryBaseDir });
    router.registerPlatform('telegram', platform);
  });

  after(() => { if (env) env.cleanup(); });

  it('/docs works before anything was ever written', async () => {
    await router(msg('/docs'), platform);
    assert.strictEqual(platform.sent.at(-1).text, 'No documents indexed yet.');
  });

  it('ingests the DOCX as searchable chunks, scoped to its owner', async () => {
    const r = await context.indexFile(FIXTURE, 'user:A');
    assert.strictEqual(r.mode, 'chunked');
    assert.ok(r.chunks >= 1);
    // mammoth backslash-escapes punctuation in the markdown; these terms must still match.
    for (const q of ['flux capacitor warranty', 'heliotrope gasket', 'model X-9', 'help@example.com']) {
      const hits = await context.search(q, { scope: 'user:A' });
      assert.ok(hits.length >= 1, `no hit for "${q}"`);
    }
    assert.match((await context.search('heliotrope', { scope: 'user:A' }))[0].content, /within 30 days/);
    assert.deepStrictEqual(await context.search('heliotrope', { scope: 'user:B' }), []);
    await router(msg('/docs'), platform);
    assert.match(platform.sent.at(-1).text, new RegExp(`\\b${r.chunks}\\b`));
  });
});
