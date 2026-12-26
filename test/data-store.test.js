/**
 * Startup must fail, readably, when the memory db cannot be written. litectx 0.41+
 * opens an unwritable store without complaint, so multis would otherwise start,
 * answer normally and lose everything it should remember.
 *
 * Runs the real daemon and CLI against a temp MULTIS_HOME with no platforms
 * enabled: a healthy store gets as far as "No platforms configured".
 */
const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const isRoot = process.getuid?.() === 0;
// Root writes through file modes, so these cases would pass for the wrong reason.
const perms = { skip: isRoot && 'permission bits do not bind root' };

let home = null;

function makeHome() {
  home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'multis-store-')), '.multis');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({
    allowed_users: [], pairing_code: 'TEST42', llm: { provider: 'mock' },
    platforms: { telegram: { enabled: false }, beeper: { enabled: false } },
    memory: { semantic: false },
  }));
  return { data: path.join(home, 'data'), db: path.join(home, 'data', 'litectx.db') };
}

const run = (...args) => spawnSync('node', args, {
  cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, MULTIS_HOME: home },
});
const daemon = () => run('src/index.js');

/** A real litectx.db with one row. `live` leaves -wal/-shm behind, like a killed daemon. */
function seed({ live = false } = {}) {
  const r = run('-e', `const c = require('./src/context'); c.init({}).then(async () => {
    await c.rememberFact('admin', 'seed'); ${live ? "process.kill(process.pid, 'SIGKILL');" : ''} })`);
  assert.ok(live ? r.signal === 'SIGKILL' : r.status === 0, r.stderr);
}

/** Make everything under the temp home writable again, then remove it. */
function unlock(dir) {
  if (!fs.existsSync(dir)) return;
  const st = fs.lstatSync(dir);
  fs.chmodSync(dir, st.isDirectory() ? 0o700 : 0o600);
  if (st.isDirectory()) for (const f of fs.readdirSync(dir)) unlock(path.join(dir, f));
}
afterEach(() => {
  if (!home) return;
  unlock(path.dirname(home));
  fs.rmSync(path.dirname(home), { recursive: true, force: true });
  home = null;
});

const listing = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : null);

function assertRefused(file) {
  const r = daemon();
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /data store is not writable/);
  assert.ok(r.stderr.includes(file), `message must name ${file}:\n${r.stderr}`);
  assert.doesNotMatch(r.stdout + r.stderr, /No platforms configured|Pairing code/);
  const audit = fs.readFileSync(path.join(home, 'logs', 'audit.log'), 'utf8');
  assert.match(audit, /"action":"data_store_unwritable"/);
}

describe('startup with a healthy data store', () => {
  it('a fresh install starts, and the check leaves nothing behind', () => {
    const { data } = makeHome();
    const r = daemon();
    assert.match(r.stderr, /No platforms configured/, r.stdout + r.stderr);
    // init's own folder only: no probe files, and no litectx.db before the first write.
    assert.deepStrictEqual(listing(data).filter((f) => f !== 'ctx' && !/^(documents|memory)/.test(f)), []);
  });

  it('the check creates a missing data directory and leaves it empty', () => {
    const { data } = makeHome();
    const r = run('-e', "require('./src/context').checkDataStore()");
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(listing(data), []);
  });

  it('a db with -wal/-shm left by a killed daemon starts', () => {
    const { db } = makeHome();
    seed({ live: true });
    assert.ok(fs.existsSync(`${db}-wal`) && fs.existsSync(`${db}-shm`));
    assert.match(daemon().stderr, /No platforms configured/);
  });

  it('an existing db starts and is left untouched', () => {
    const { data, db } = makeHome();
    seed();
    const bytes = fs.readFileSync(db);
    assert.match(daemon().stderr, /No platforms configured/);
    assert.deepStrictEqual(listing(data).filter((f) => f.startsWith('.write-check')), []);
    assert.ok(fs.readFileSync(db).equals(bytes));
  });
});

describe('startup refuses an unwritable data store', () => {
  it('data directory not writable (no db yet)', perms, () => {
    const { data, db } = makeHome();
    fs.mkdirSync(path.join(data, 'ctx'), { recursive: true });
    fs.chmodSync(data, 0o500);
    assertRefused(db);
    assert.deepStrictEqual(listing(data), ['ctx']);
  });

  it('data directory not writable (db present and writable)', perms, () => {
    const { data, db } = makeHome();
    seed();
    fs.chmodSync(data, 0o500);
    assertRefused(db);
  });

  it('data directory cannot be created', () => {
    const { data, db } = makeHome();
    fs.writeFileSync(data, 'a file where the directory should be');
    assertRefused(db);
  });

  for (const side of ['', '-wal', '-shm']) {
    it(`litectx.db${side} is read-only`, perms, () => {
      const { data, db } = makeHome();
      seed({ live: side !== '' });
      fs.chmodSync(db + side, 0o400);
      const before = listing(data);
      assertRefused(db + side);
      // Nothing new: SQLite would give new -wal/-shm files the db's read-only mode.
      assert.deepStrictEqual(listing(data).filter((f) => f !== 'ctx'), before.filter((f) => f !== 'ctx'));
    });
  }

  it('`multis start` says so in the terminal and spawns nothing', perms, () => {
    const { data, db } = makeHome();
    seed();
    fs.chmodSync(db, 0o400);
    const r = run('bin/multis.js', 'start');
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /multis not started: data store is not writable/);
    assert.ok(r.stderr.includes(db));
    assert.doesNotMatch(r.stdout, /multis started/);
    assert.ok(!fs.existsSync(path.join(data, '..', 'run', 'multis.pid')), 'no PID file');
  });
});
