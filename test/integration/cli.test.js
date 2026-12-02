const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CLI = path.join(__dirname, '..', '..', 'bin', 'multis.js');

describe('CLI commands', () => {
  let tmpDir, origHome;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'multis-cli-'));
    origHome = process.env.HOME;
  });

  after(() => {
    process.env.HOME = origHome;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function run(args, opts = {}) {
    const env = { ...process.env, HOME: tmpDir, ...opts.env };
    try {
      return { stdout: execSync(`node ${CLI} ${args}`, { encoding: 'utf-8', env, timeout: 10000 }), code: 0 };
    } catch (err) {
      return { stdout: err.stdout || '', stderr: err.stderr || '', code: err.status };
    }
  }

  it('no args shows interactive menu', () => {
    const r = run('');
    assert.match(r.stdout, /multis/);
    assert.match(r.stdout, /init|start|stop|status|doctor/);
  });

  it('unknown command prints usage and exits 1', () => {
    const r = run('bogus');
    assert.strictEqual(r.code, 1);
  });

  it('status with no PID file says not running', () => {
    const r = run('status');
    assert.match(r.stdout, /not running/);
  });

  it('stop with no PID file says not running', () => {
    const r = run('stop');
    assert.match(r.stdout, /not running/);
  });

  it('start without config says run init', () => {
    const r = run('start');
    assert.match(r.stdout || r.stderr, /Run: multis init|No config found/);
    assert.notStrictEqual(r.code, 0);
  });

  it('doctor runs checks and reports results', () => {
    // Create minimal config so doctor has something to check
    const multisDir = path.join(tmpDir, '.multis');
    fs.mkdirSync(multisDir, { recursive: true });
    for (const sub of ['data', 'auth', 'logs', 'run']) {
      fs.mkdirSync(path.join(multisDir, sub), { recursive: true });
    }
    fs.writeFileSync(path.join(multisDir, 'config.json'), JSON.stringify({
      owner_id: 'test1',
      allowed_users: ['test1'],
      llm: { provider: 'ollama' },
      platforms: {}
    }));
    fs.writeFileSync(path.join(multisDir, 'auth', 'governance.json'), JSON.stringify({
      commands: { allowlist: [], denylist: [] }
    }));

    const r = run('doctor');
    assert.match(r.stdout, /Node\.js/);
    assert.match(r.stdout, /Config/);
    assert.match(r.stdout, /checks passed/);
  });

  it('doctor flags Node 20 as unsupported (engines requires >=22)', () => {
    const preload = path.join(tmpDir, 'fake-node20.js');
    fs.writeFileSync(preload, "Object.defineProperty(process.versions, 'node', { value: '20.11.0' });");
    const r = run('doctor', { env: { NODE_OPTIONS: `--require ${preload}` } });
    assert.match(r.stdout, /── Issues[\s\S]*Node\.js\s+v20\.11\.0/);
  });

  it('start refuses a bad governance.json before spawning: readable error, non-zero, no PID file', () => {
    const multisDir = path.join(tmpDir, '.multis');
    for (const sub of ['data', 'auth', 'logs', 'run']) fs.mkdirSync(path.join(multisDir, sub), { recursive: true });
    fs.writeFileSync(path.join(multisDir, 'config.json'), JSON.stringify({
      owner_id: 'test1', allowed_users: ['test1'], llm: { provider: 'ollama' }, platforms: {}
    }));
    fs.writeFileSync(path.join(multisDir, 'auth', 'governance.json'), JSON.stringify({
      commands: { allowlist: ['ls'], denylist: [] }, paths: { allowed: ['.*'], denied: [] }
    }));
    const pid = path.join(multisDir, 'run', 'multis.pid');
    fs.rmSync(pid, { force: true });

    const r = run('start 2>&1');
    assert.notStrictEqual(r.code, 0);
    assert.match(r.stdout + (r.stderr || ''), /multis not started: .*paths\.allowed\[0\]/);
    assert.doesNotMatch(r.stdout + (r.stderr || ''), /multis started/);
    assert.strictEqual(fs.existsSync(pid), false, 'no PID file for a daemon that was never spawned');
  });

  it('status detects stale PID file and cleans up', () => {
    const multisDir = path.join(tmpDir, '.multis');
    fs.mkdirSync(multisDir, { recursive: true });
    // Write a PID that definitely doesn't exist
    fs.mkdirSync(path.join(multisDir, 'run'), { recursive: true });
    fs.writeFileSync(path.join(multisDir, 'run', 'multis.pid'), '999999999');

    const r = run('status');
    assert.match(r.stdout, /not running/);
    // PID file should be cleaned up
    assert.strictEqual(fs.existsSync(path.join(multisDir, 'run', 'multis.pid')), false);
  });
});
