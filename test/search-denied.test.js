/**
 * grep_files and find_files must not return content or names from governance.paths.denied,
 * wherever the search starts. Real grep and find on a temp HOME.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { TOOLS } = require('../src/tools/definitions');
const { createGate } = require('../src/governance/gate');
const { createMessageRouter, createSchedulerTick } = require('../src/bot/handlers');
const { buildToolRegistry } = require('../src/tools/registry');
const { createTestEnv, mockPlatform, msg } = require('./helpers/setup');

const grep = TOOLS.find((t) => t.name === 'grep_files');
const find = TOOLS.find((t) => t.name === 'find_files');
const DENIED = ['~/.multis/config.json', '~/.multis/config.json.bak', '~/.ssh', '/etc/shadow'];
const GOV = { commands: { allowlist: ['echo'], denylist: ['rm'] }, paths: { allowed: ['/'], denied: DENIED } };
// Every denied file holds HIDDEN and every denied name holds one of these.
const LEAK = /HIDDEN|config\.json|id_rsa|hidden-key|binary-key/;

let env, home, realHome, denied;
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
  fs.writeFileSync(path.join(home, rel), text);
};

before(async () => {
  env = createTestEnv({ allowed_users: ['user1'], owner_id: 'user1', llm: { provider: 'mock', apiKey: 'test' } });
  realHome = process.env.HOME;
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'multis-denied-')));
  process.env.HOME = home;
  write('.multis/config.json', 'needle HIDDEN apiKey\n');
  write('.multis/config.json.bak', 'needle HIDDEN apiKey\n');
  write('.ssh/id_rsa', 'needle HIDDEN\n');
  write('.ssh/deep/er/hidden-key', 'needle HIDDEN\n');
  write('.ssh/deep/hidden-key\nsecond:line', 'needle HIDDEN\n');
  write('.ssh/binary-key', 'needle HIDDEN\0\x01\n');
  write('.ssh/many', 'needle HIDDEN\n'.repeat(2000));
  write('.sshfoo/sibling.txt', 'needle visible-sibling\n');
  write('.multis/notes.txt', 'needle visible-notes\n');
  write('docs/plain.txt', 'needle visible-plain\n');
  write('docs/a:1:b.txt', 'needle visible-colon\n');
  write('docs/two\nlines.txt', 'needle visible-newline\n');
  fs.symlinkSync(path.join(home, '.multis/config.json'), path.join(home, 'docs/hidden-key-link'));
  fs.symlinkSync(path.join(home, '.ssh'), path.join(home, 'sshdir'));
  denied = (await createGate({ config: {}, governance: GOV, fileless: true })).deniedPaths;
});

after(() => {
  process.env.HOME = realHome;
  fs.rmSync(home, { recursive: true, force: true });
  env.cleanup();
});

const ctx = (list = denied) => ({ senderId: 'user1', deniedPaths: list });
const STARTS = [undefined, '~', '~/.multis', '~/docs', '~/sshdir', '~/.ssh', '~/.ssh/deep', '~/.multis/config.json', '~/docs/hidden-key-link'];

describe('grep_files and the denied list', () => {
  it('the Gate hands the tools its own expanded deny list', () => {
    assert.deepStrictEqual(denied, DENIED.map((p) => p.replace(/^~/, home)));
  });

  for (const options of [undefined, '-r', '-rn', '-rni', '-rl', '-rc', '-rH', '-rlc', '-rwH', '-r -n', '-r -l']) {
    it(`returns nothing from a denied path with options ${options}`, async () => {
      for (const start of STARTS) {
        const out = await grep.execute({ pattern: 'needle', path: start, options }, ctx());
        // The search root itself may be named in an error; nothing under it may be.
        assert.doesNotMatch(out, LEAK, `from ${start}: ${out}`);
      }
    });
  }

  it('still returns what is allowed, in grep\'s own format', async () => {
    const out = await grep.execute({ pattern: 'needle' }, ctx());
    for (const want of ['.sshfoo/sibling.txt:1:needle visible-sibling', '.multis/notes.txt:1:needle visible-notes',
      'docs/plain.txt:1:needle visible-plain', 'docs/a:1:b.txt:1:needle visible-colon', 'docs/two\nlines.txt:1:needle visible-newline']) {
      assert.ok(out.includes(`${home}/${want}`), `${want} missing from:\n${out}`);
    }
    const names = await grep.execute({ pattern: 'needle', options: '-rl' }, ctx());
    assert.strictEqual(names.trim().split(`${home}/`).filter(Boolean).length, 5, names);
    const counts = await grep.execute({ pattern: 'needle', path: '~/docs', options: '-rc' }, ctx());
    assert.ok(counts.includes(`${home}/docs/plain.txt:1`), counts);
  });

  it('a single allowed file works, and no match says so', async () => {
    assert.match(await grep.execute({ pattern: 'needle', path: '~/docs/plain.txt' }, ctx()), /visible-plain/);
    assert.strictEqual(await grep.execute({ pattern: 'nowhere-to-be-found' }, ctx()), 'No matches found.');
    // Only denied files match: the same answer, not a list or a count of them.
    assert.strictEqual(await grep.execute({ pattern: 'HIDDEN' }, ctx()), 'No matches found.');
  });

  it('errors are still reported, without naming anything under the start', async () => {
    assert.match(await grep.execute({ pattern: 'x[', path: '~/docs' }, ctx()), /^Error: grep: /);
    assert.match(await grep.execute({ pattern: 'x', path: '~/absent' }, ctx()), /No such file or directory/);
    assert.match(await grep.execute({ pattern: 'x', path: '~/docs', options: '-i' }, ctx()), /Is a directory/);
    assert.match(await find.execute({ name: 'x', path: '~/absent' }, ctx()), /No such file or directory/);
    const shut = path.join(home, '.ssh/shut');
    fs.writeFileSync(shut, 'needle');
    fs.chmodSync(shut, 0o000);
    try {
      assert.doesNotMatch(await grep.execute({ pattern: 'nowhere-to-be-found' }, ctx()), /shut|\.ssh/);
    } finally {
      fs.rmSync(shut, { force: true });
    }
  });

  it('a denied entry reached through a symlink in the list is still denied', async () => {
    const out = await grep.execute({ pattern: 'needle' }, ctx([path.join(home, 'sshdir')]));
    assert.doesNotMatch(out, /\/\.ssh\//, out);
  });

  it('with an empty list the output is grep\'s own, and with no list it refuses', async () => {
    const raw = execFileSync('grep', ['-rn', '--', 'needle', path.join(home, 'docs')], { encoding: 'utf8' });
    assert.strictEqual(await grep.execute({ pattern: 'needle', path: '~/docs' }, ctx([])), raw);
    for (const list of [undefined, null, 'x']) {
      const out = await grep.execute({ pattern: 'needle' }, { senderId: 'user1', deniedPaths: list });
      assert.match(out, /^Denied: /);
      assert.doesNotMatch(out, /needle|HIDDEN/);
    }
  });
});

describe('find_files and the denied list', () => {
  it('names nothing under a denied path, from any start', async () => {
    for (const start of STARTS) {
      for (const name of ['*', 'config', 'key', 'id_rsa']) {
        const out = await find.execute({ name, path: start }, ctx());
        const listed = out.split('\n').filter((l) => !(start && l === start.replace(/^~/, home)));
        assert.doesNotMatch(listed.join('\n'), /config\.json|id_rsa|hidden-key|binary-key|\.ssh(\/|$)|second:line/m, `${name} from ${start}: ${out}`);
      }
    }
  });

  it('still lists what is allowed, past many denied names', async () => {
    for (let i = 0; i < 300; i++) write(`.ssh/filler-with-a-long-name-${i}`, '');
    write('zz/last-visible', '');
    const out = await find.execute({ name: '*' }, ctx());
    assert.ok(out.includes(`${home}/zz/last-visible\n`), out);
    assert.ok(out.includes(`${home}/.sshfoo/sibling.txt`), out);
    assert.doesNotMatch(out, /filler/);
    assert.strictEqual(await find.execute({ name: 'id_rsa' }, ctx()), 'No files found.');
  });

  it('with an empty list the output is find\'s own, and with no list it refuses', async () => {
    const dir = path.join(home, 'docs');
    const raw = execFileSync('find', [dir, '-maxdepth', '6', '-iname', '*'], { encoding: 'utf8' });
    assert.strictEqual(await find.execute({ name: '*', path: '~/docs' }, ctx([])), raw);
    assert.match(await find.execute({ name: '*' }, { senderId: 'user1' }), /^Denied: /);
  });
});

// The tools' 10 s limit, waited out once: every case runs at the same time.
describe('a search that hits the time limit', () => {
  const SLOW = 'Error: the search took too long. Give a smaller folder.';
  let realPath;

  before(() => {
    const real = (tool) => execFileSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim();
    const fifo = path.join(home, 'fifo');
    execFileSync('mkfifo', [fifo]);
    // The real grep with a pipe nobody writes to after its files: it finds what it finds, then
    // blocks. So what it had not flushed by then is lost, as in a slow search.
    write('bin/grep', `#!/bin/sh
case "$*" in
  *--null*stuck-read*|*--null*slow-read*|*--null*two-batches*) ;;
  *two-batches*) [ -e '${home}/batch' ] && exec sleep 30; : > '${home}/batch'; echo 'first batch line'; exit 0 ;;
  *early-line*) echo 'early line'; exec sleep 30 ;;
  *stuck-read*) exec sleep 30 ;;
  *slow-read*|*--null*|*unfiltered*) exec ${real('grep')} "$@" '${fifo}' ;;
esac
exec ${real('grep')} "$@"
`);
    write('bin/find', `#!/bin/sh
case "$*" in
  *partial*) printf '%s\\0' '${home}/.ssh/id_rsa' '${home}/docs/plain.txt' ;;
  *only-denied*) printf '%s\\0' '${home}/.ssh/id_rsa' ;;
  *early-name*) echo 'early name' ;;
esac
exec sleep 30
`);
    for (const tool of ['grep', 'find']) fs.chmodSync(path.join(home, 'bin', tool), 0o755);
    write('slow/a.txt', 'slow-read stuck-read\n');
    // More names than one grep call takes, so the second pass runs twice.
    for (let i = 0; i < 600; i++) write(`batches/${'n'.repeat(200)}${i}`, 'two-batches\n');
    realPath = process.env.PATH;
    process.env.PATH = `${path.join(home, 'bin')}${path.delimiter}${realPath}`;
  });

  after(() => {
    process.env.PATH = realPath;
    fs.rmSync(path.join(home, 'batches'), { recursive: true, force: true });
  });

  it('returns what it found, filtered, or says it took too long', async () => {
    const g = (pattern, start, list) => grep.execute({ pattern, path: start }, ctx(list));
    const f = (name, list) => find.execute({ name }, ctx(list));
    const [found, none, onlyDenied, slowRead, stuckRead, plainGrep, names, noNames, deniedNames, plainFind,
      earlyLine, earlyName, batches] = await Promise.all([
      g('needle'), g('nowhere-to-be-found'), g('HIDDEN'), g('slow-read', '~/slow'), g('stuck-read', '~/slow'),
      g('unfiltered', '~/docs', []), f('partial'), f('nothing'), f('only-denied'), f('nothing', []),
      g('early-line', '~/docs', []), f('early-name', []), g('two-batches', '~/batches'),
    ]);
    assert.match(found, /docs\/plain\.txt:1:needle visible-plain/);
    assert.match(found, /\.multis\/notes\.txt:1:needle visible-notes/);
    assert.doesNotMatch(found, LEAK);
    assert.match(slowRead, /slow\/a\.txt:1:slow-read/);
    assert.strictEqual(names, `${home}/docs/plain.txt\n`);
    // What was found wins over the message: with no list, and when a later batch is the slow one.
    assert.deepStrictEqual([earlyLine, earlyName, batches], ['early line\n', 'early name\n', 'first batch line\n']);
    for (const out of [none, onlyDenied, stuckRead, plainGrep, noNames, deniedNames, plainFind]) assert.strictEqual(out, SLOW);
  });
});

describe('the deny list reaches the tools on both doors', () => {
  const calls = [['grep_files', { pattern: 'needle' }], ['find_files', { name: '*' }]];
  /** Calls both search tools, then answers; `seen` holds the tool results. */
  function searcher() {
    const seen = [];
    let step = 0;
    return {
      seen,
      generate: async (messages) => {
        const last = messages.at(-1);
        if (last.role === 'tool') seen.push(String(last.content));
        const call = calls[step++];
        const usage = { inputTokens: 1, outputTokens: 1 };
        return call ? { text: '', toolCalls: [{ id: `s${step}`, name: call[0], arguments: call[1] }], usage } : { text: 'end', toolCalls: [], usage };
      },
    };
  }
  const indexer = { search: async () => [], recallMemory: async () => [], recentMemory: async () => [], rememberEpisode: async () => ({}), promotionSweep: async () => 0 };
  const check = (seen) => {
    assert.strictEqual(seen.length, 2);
    for (const out of seen) assert.doesNotMatch(out, /HIDDEN|config\.json|id_rsa/, out);
    assert.match(seen[0], /visible-plain/);
    assert.match(seen[1], /plain\.txt/);
  };
  const deps = (provider) => ({ provider, indexer, toolsConfig: {}, runtimePlatform: 'linux', governanceFile: GOV, memoryBaseDir: env.memoryBaseDir });

  it('an attended /ask', async () => {
    const provider = searcher();
    const router = createMessageRouter(env.config, deps(provider));
    const telegram = mockPlatform();
    router.registerPlatform('telegram', telegram);
    await router(msg('/ask look', { chatId: 'user1' }), telegram);
    check(provider.seen);
  });

  it('an unattended --agent job', async () => {
    const provider = searcher();
    const telegram = mockPlatform();
    const bundle = await createGate({ config: env.config, governance: GOV, fileless: true });
    const tick = createSchedulerTick({
      platformRegistry: new Map([['telegram', telegram]]), config: env.config, provider, indexer,
      allTools: buildToolRegistry({}, 'linux'), toolsConfig: {}, runtimePlatform: 'linux',
      gov: { resolve: async () => ({ ...bundle, haltNotified: new Set() }) },
    });
    await tick({ id: 'j1', type: 'once', agentic: true, action: 'look', chatId: 'user1', platformName: 'telegram' });
    check(provider.seen);
  });
});
