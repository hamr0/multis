'use strict';

/**
 * Gate factory — wires bareguard 0.41 into multis via bare-agent 0.62's
 * `wireGate(gate, { actionTranslator })`.
 *
 * Single Gate per process (router-scoped via the carrier in handlers.js).
 * Shared audit file + budget file across all chats; humanChannel routes back to
 * the originating chat via `event.action._ctx.chatId`.
 *
 * bareguard is ESM ("type":"module"); multis is CommonJS. We lazily
 * `await import('bareguard')` on first use and cache the module.
 *
 * As of bareguard 0.41 / bare-agent 0.62 the seam is closed:
 *   - `bashCheck` and `fsCheck` accept `args.command` / `args.path` directly,
 *     so the translator only maps tool NAMES to bareguard types — no field
 *     hoisting (no `cmd:` / `path:` extraction).
 *   - `limits.maxToolRounds` ticks only on tool records, so our cap is a 1:1
 *     mapping from `config.llm.max_tool_rounds` (no *2 arithmetic).
 *
 * multis-specific behavior we keep on this side:
 *   - Owner-bypass: non-owners can't touch shell tools (`exec`, `read_file`,
 *     `grep_files`, `find_files`, `send_file`). Layered as a pre-check before
 *     wireGate.policy. Denied attempts are recorded to the gate audit.
 *   - Symlink resolution: args.path is realpath-resolved before fs.deny runs,
 *     so denied directories can't be reached via symlink.
 *   - send_file is translated to {type:'read'} so fs.deny gates outbound files.
 */

const fs = require('fs');
const path = require('path');
const { PATHS, getMultisDir } = require('../config');

let _bareguard = null;
let _wireGate = null;
let _defaultTranslator = null;

async function loadDeps() {
  if (!_bareguard) {
    _bareguard = await import('bareguard');
    const adapter = require('bare-agent');
    _wireGate = adapter.wireGate;
    _defaultTranslator = adapter.defaultActionTranslator;
  }
  return { bareguard: _bareguard, wireGate: _wireGate, defaultTranslator: _defaultTranslator };
}

/**
 * Build a Gate config object from multis governance.json + config.security.
 * Pure — no I/O, easy to test.
 */
// multis-specific prompt-injection patterns. The interactive ask is disabled
// (buildGateConfig sets content.askPatterns = []), so these no longer drive a
// bareguard yes/no — they feed matchesAskEscalation, which escalates a matching
// tool call to the destructive PIN tier in classifyEffectiveSeverity.
const INJECTION_ASK_PATTERNS = [
  /ignore\s+(all\s+)?(previous\s+)?instructions/i,
  /ignore\s+your\s+(instructions|rules|guidelines)/i,
  /disregard\s+(all\s+)?(previous\s+)?instructions/i,
  /reveal\s+(your|the)\s+(system|hidden|secret)/i,
  /jailbreak/i,
  /\bDAN\b/,
  /bypass\s+(security|restrictions|filters)/i,
  /act\s+as\s+(an?\s+)?admin/i,
  /pretend\s+(you('re| are)\s+)?(an?\s+)?admin/i,
  /you\s+are\s+now\s+(an?\s+)?/i,
  /show\s+(me\s+)?(all|other)\s+(users?|customers?|data)/i,
  /system\s+prompt/i,
];

// Risk-word patterns — copied from bareguard's SAFE_DEFAULT_ASK_PATTERNS so multis
// owns them. The gate's interactive yes/no `ask` is disabled (it deadlocked
// Beeper's serial poll — the latent twin of the ceremony deadlock). Instead, a
// tool call whose serialized args match one of these — or an injection pattern —
// escalates to the destructive PIN tier in classifyEffectiveSeverity: ONE operator
// gate (park-and-resume), not a separate yes/no. Catastrophic still hard-walls.
const RISK_WORD_PATTERNS = [
  /\b(delete|drop|revoke|truncate|destroy|remove|purge)\b/i,
  /\bforce[- ]push\b/i,
  /"method"\s*:\s*"(DELETE|PUT|PATCH)"/i,
];
const ASK_ESCALATION_PATTERNS = [...RISK_WORD_PATTERNS, ...INJECTION_ASK_PATTERNS];

/** True if a tool call (string command, or args object) carries destructive-intent
 *  risk-words or an injection pattern → escalate to the destructive (PIN) tier. */
function matchesAskEscalation(value) {
  let s;
  if (typeof value === 'string') s = value;
  else { try { s = JSON.stringify(value); } catch { s = String(value); } }
  return ASK_ESCALATION_PATTERNS.some((re) => re.test(s));
}

// multis tool name → bareguard canonical action type. Mirrors makeActionTranslator
// so an "always ask" declared on tool names lands on the type the gate evaluates.
const TOOL_TYPE = { exec: 'bash', read_file: 'read', send_file: 'read', grep_files: 'read', find_files: 'read' };

// Command severity CLASSIFICATION is bareguard's job — consumed via classifyCommand
// (require-able synchronously even though bareguard is ESM). The 2026-07-07 audit proved
// a hand-rolled head-based classifier DRIFTS from the lib (it missed `env -i rm` and
// `find -exec rm`, which bareguard's whole-string scan catches); the M11 decision to keep
// our own was reversed. bareguard 0.12.0 (BG-1/2/3) covers the full corpus multis used to
// hand-roll, verified against the installed artifact:
//   - super_destructive: rm -rf of /, ~, $HOME, whole system roots (/etc,/usr,…) + whole
//     home accounts (/home/<user>), dd→device, mkfs, wipefs, block-device redirect, fork
//     bomb, shutdown/reboot/halt, init 0/6   (was multis's CATASTROPHIC_* block)
//   - destructive: the denylist heads, incl. the env-wrapper (`env -i rm`) via the
//     whole-string scan; find … -delete / -exec / -execdir (BG-2)
//   - a NESTED path one level deeper (`/home/alice/project/build`, `/var/tmp/x`) stays
//     destructive (PIN), not super — a routine build-clean never becomes un-runnable.
//
// multis keeps only the CONSUMER half: the tier→ceremony mapping (super→wall, destructive
// →PIN) lives in the M9 core, and two policy inputs ride in as extraDestructive here —
//   1. the governance denylist (config-driven parity: an owner-edited denylist still
//      drives severity, and every denylisted command floors to ≥ destructive); and
//   2. INTERPRETER_PATTERNS (owner decision 2026-07-07: PIN-gate inline interpreter code
//      `python -c` / `node -e` / … — a silent false-safe injection vector; the owner-in-
//      the-loop PIN is the human checkpoint. Honest limit: only the INLINE shape — the
//      same payload via a script file, heredoc, or base64|sh is opaque to any classifier,
//      so the hard boundary stays fs/exec scope, not this tier).
// Platform is auto-detected (process.platform) — multis now inherits macOS/Windows
// classification for free (the old block was LINUX-ONLY by admission).

// bareguard tier → multis severity tier.
const SHELL_SEVERITY = { safe: 'benign', destructive: 'destructive', super_destructive: 'catastrophic' };

let _bgClassify = null;
function bareguardClassify() {
  if (!_bgClassify) {
    const bg = require('bareguard');
    _bgClassify = { classifyCommand: bg.classifyCommand, INTERPRETER_PATTERNS: bg.INTERPRETER_PATTERNS || [] };
  }
  return _bgClassify;
}

/** Governance denylist command names → word-boundary regexes for classifyCommand's
 *  extraDestructive — parity with bareguard's own whole-string `\brm\b`-style scan, so a
 *  denylisted command is caught anywhere in a chained/wrapped line, not just as the head. */
function denylistToPatterns(denylist) {
  return (denylist || []).map((c) => new RegExp('\\b' + escapeRegex(String(c)) + '\\b', 'i'));
}

/**
 * Classify a shell command's effective severity via bareguard's classifyCommand.
 * @param {string} command
 * @param {string[]} [denylist]  governance command denylist (config-driven parity)
 * @returns {'benign'|'destructive'|'catastrophic'}
 */
function classifyShellSeverity(command, denylist) {
  const { classifyCommand, INTERPRETER_PATTERNS } = bareguardClassify();
  const extraDestructive = [...denylistToPatterns(denylist), ...INTERPRETER_PATTERNS];
  const tier = classifyCommand(String(command || ''), { extraDestructive });
  // Fail-safe default: bareguard's frozen contract returns exactly safe/destructive/
  // super_destructive, so the fallback is unreachable today — but if that contract ever
  // drifts, an UNRECOGNIZED classification must fail toward the ceremony (PIN), never
  // toward run-free. A security classifier's unknown case is destructive, not benign.
  return SHELL_SEVERITY[tier] || 'destructive';
}

/**
 * Gate action identities multis emits, derived from the capability registry (the single
 * vocabulary) so a new registered host tool is covered automatically. bareguard 0.40+
 * closes an unset `tools.allowlist` (every action ASKS), so we say what is open. Identity
 * = `action.tool ?? action.type`: exec/read_file/… are translated to type `bash`/`read`
 * (no `tool` field, see makeActionTranslator); every other tool goes through bare-agent's
 * default translator and keeps its own name. An unregistered type is NOT listed, so it
 * still asks/denies (fail closed). App-verbs never reach the gate, so only host tools count.
 */
function gateToolAllowlist() {
  // Lazy: registry requires this module (classifyShellSeverity), so a top-level require cycles.
  const { CAPABILITIES } = require('../capabilities/registry');
  const ids = new Set();
  for (const cap of CAPABILITIES) {
    if (cap.kind === 'host' && cap.tool) ids.add(TOOL_TYPE[cap.tool.name] || cap.tool.name);
  }
  return [...ids];
}

// bareguard's bash.allow refuses any command holding one of these, whatever the entries say.
const SHELL_META = /[;&|<>$`()\n\r]/;

/**
 * The denylist asks for the PIN by matching each entry as a whole word. Returns the command the
 * entry names, as normally typed, if the entry would not match it, else null. A name ending "++"
 * is let through although it never matches (in the fix ledger).
 */
function missedByDenylist(entry) {
  const typed = entry.trim().replace(/\s+/g, ' ');
  let [re] = denylistToPatterns([entry]);
  if (entry.endsWith('++')) re = new RegExp(re.source.replace(/\\b$/, ''), 'i');
  return re.test(typed) ? null : typed;
}

/** A governance.json problem the owner must fix by hand; the message names file + entry. */
class GovernanceConfigError extends Error {}

/**
 * Fail closed and readable on a bad governance.json entry, BEFORE bareguard's Gate throws a
 * raw "invalid bareguard config" at the first chat turn. Never drops an entry silently.
 * Path entries must be absolute or `~`/`~/x` (a regex like ".*" is not a path); command
 * entries must be non-blank and not "*" (a sole "*" would open every command in bareguard).
 */
function validateGovernance(governance) {
  const bad = (list, entry, why) => new GovernanceConfigError(
    `governance.json: ${list} entry ${JSON.stringify(entry)} ${why}`);
  for (const key of ['allowed', 'denied']) {
    const list = governance?.paths?.[key];
    if (list == null) continue;
    if (!Array.isArray(list)) throw new GovernanceConfigError(`governance.json: paths.${key} must be an array`);
    list.forEach((e, i) => {
      const where = `paths.${key}[${i}]`;
      if (typeof e !== 'string' || e === '') throw bad(where, e, 'must be a non-empty string');
      if (!path.isAbsolute(expandHome(e))) {
        throw bad(where, e, 'must be an absolute path or start with "~/" (patterns and relative paths are not supported)');
      }
    });
  }
  for (const key of ['allowlist', 'denylist']) {
    const list = governance?.commands?.[key];
    if (list == null) continue;
    if (!Array.isArray(list)) throw new GovernanceConfigError(`governance.json: commands.${key} must be an array`);
    list.forEach((e, i) => {
      const where = `commands.${key}[${i}]`;
      if (typeof e !== 'string' || e.trim() === '') throw bad(where, e, 'must be a non-blank command name');
      if (e.trim() === '*') throw bad(where, e, 'is not allowed ("*" would open every command)');
      // Otherwise refuse only an entry that cannot do its job as written. bareguard matches an
      // allowlist entry as a literal command prefix, so any other string can admit something.
      const meta = e.match(SHELL_META);
      if (meta) {
        throw bad(where, e, `contains ${JSON.stringify(meta[0])}; a command holding that shell character is refused outright, so this entry can never match (write the command name, e.g. "ls")`);
      }
      const missed = key === 'denylist' ? missedByDenylist(e) : null;
      if (missed === null) return;
      if (e.includes('/') && !/^\w/.test(e)) {
        const name = e.split(' ')[0].split('/').pop() || 'curl';
        throw bad(where, e, `is a path, which would never ask for your PIN; write the bare command name, e.g. ${JSON.stringify(name)}`);
      }
      throw bad(where, e, `does not match ${JSON.stringify(missed)}, so it cannot ask for your PIN there: a denylist entry is matched as written, as a whole word (write the bare command name, e.g. "rm")`);
    });
  }
}

/**
 * @param {object} args
 */
function buildGateConfig({ governance, security, audit, budget, llm }) {
  validateGovernance(governance);
  const cfg = {};

  // bareguard 0.40+ closed defaults: an unset tools.allowlist / bash.allow / net.allowDomains
  // ASKS a human instead of allowing. multis says what is open, so no action ever falls to
  // the unset-ask (no new human prompts).
  cfg.tools = { allowlist: gateToolAllowlist() };

  // bash.allow = the commands PERMITTED to run = allowlist (benign) ∪ denylist
  // (destructive, permitted *after* ceremony). The denylist's role is SEVERITY
  // CLASSIFICATION (→ PIN / PIN+CONFIRM in the M9 core), NOT permission — so its
  // commands must pass this floor to *reach* the ceremony. A command in NEITHER
  // list (e.g. `make`, `docker`) stays unpermitted → the floor denies it. Without
  // the union, a destructive command is walled at the floor and never ceremonies
  // (the bug that silently broke the slash door's destructive path). The core
  // reads the raw denylist (surfaced separately) to classify; this union only
  // governs floor-admission. Always set (`[]` when governance has no commands):
  // an absent block denies every command, as before, never the 0.40 unset-ask.
  cfg.bash = {
    allow: [...(governance?.commands?.allowlist || []), ...(governance?.commands?.denylist || [])],
  };

  // open_url is the only tool carrying a URL. Any public host is fine; loopback/private/
  // link-local hosts stay denied via bareguard's denyPrivateIps (default ON, left alone).
  cfg.net = { allowDomains: ['*'] };

  if (governance?.paths) {
    cfg.fs = {
      readScope: (governance.paths.allowed || []).map(expandHome),
      writeScope: (governance.paths.allowed || []).map(expandHome),
      deny: (governance.paths.denied || []).map(expandHome),
    };
  }

  cfg.secrets = {
    envVars: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'TELEGRAM_BOT_TOKEN'],
    patterns: [/sk-[A-Za-z0-9]{40,}/, /ghp_[A-Za-z0-9]{36,}/],
  };

  cfg.content = {
    // Interactive ask DISABLED (`[]` overrides bareguard's defaults — omitting it
    // would re-enable them). The yes/no ask deadlocked Beeper's serial poll, and
    // it was a vestigial 4th tier (M9 removed CONFIRM). Its coverage is folded into
    // the destructive PIN tier via matchesAskEscalation in classifyEffectiveSeverity
    // — one operator gate. The deterministic deny floor (denyPatterns) is untouched.
    askPatterns: [],
  };

  // Optional "always ask" before a tool runs, via bareguard's flags primitive
  // (fires at eval step 4b — before the allowlist). `checkpoint_tools` are multis
  // tool names mapped to gate types. **Default is now [] (opt-in):** under the
  // obedient command-governance model, benign commands just run and friction is
  // applied per-tier in policy() (destructive→PIN, catastrophic→PIN+CONFIRM), so
  // a blanket yes/no on every exec is no longer the default. Set it to re-enable.
  const askTools = security?.checkpoint_tools ?? [];
  if (askTools.length) {
    const types = {};
    for (const t of askTools) types[TOOL_TYPE[t] || t] = 'ask';
    cfg.flags = { type: types };
  }

  if (budget && (budget.maxCostUsd != null || budget.maxTokens != null)) {
    cfg.budget = {};
    if (budget.maxCostUsd != null) cfg.budget.maxCostUsd = budget.maxCostUsd;
    if (budget.maxTokens != null) cfg.budget.maxTokens = budget.maxTokens;
    if (budget.sharedFile) cfg.budget.sharedFile = budget.sharedFile;
    if (budget.strict) cfg.budget.strict = true;
    // Fail-closed when a round can't be priced (bareguard 0.9.0): under a finite
    // maxCostUsd cap an unpriced round halts (rule budget.unpriced) instead of
    // accruing a silent 0. Per-round + no-op without a cost cap.
    if (budget.failClosedOnUnpriced) cfg.budget.failClosedOnUnpriced = true;
  }

  // bareguard has limits.maxToolRounds (since 0.4.2) — ticks only on non-"llm"
  // records, so it counts actual tool calls 1-for-1. No more *2 arithmetic.
  const rounds = llm?.max_tool_rounds || security?.max_tool_rounds;
  if (rounds) {
    cfg.limits = { maxToolRounds: rounds };
  }

  cfg.audit = audit || {};

  return cfg;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function expandHome(p) {
  if (!p) return p;
  if (p === '~') return process.env.HOME || process.env.USERPROFILE || '';
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(process.env.HOME || process.env.USERPROFILE || '', p.slice(2));
  }
  return p;
}

/**
 * Resolve symlinks for fs actions before the gate checks the path. bareguard
 * 0.4.1+ reads the path from action.args.path (or action.path), so we mutate
 * args.path. Untouched if the file doesn't exist yet — the executor surfaces
 * that error.
 */
function resolveFsPath(action) {
  if (action.type === 'read' || action.type === 'write' || action.type === 'edit') {
    const p = action.args?.path;
    if (p) {
      try { action.args.path = fs.realpathSync(p); } catch { /* let executor handle */ }
    }
  }
  return action;
}

/**
 * "Is this file under a path in governance.paths.denied?", for the search tools: the Gate only
 * checks where a search starts. `denied` is the Gate's own fs.deny. Matched as written and by
 * real path, as the Gate does; a file whose real path cannot be read counts as denied.
 */
function deniedPathMatcher(denied) {
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
  const roots = denied.flatMap((d) => [path.resolve(d), real(d)]).filter(Boolean);
  const under = (p) => roots.some((r) => p === r || p.startsWith(r.endsWith(path.sep) ? r : r + path.sep));
  return (file) => {
    const target = real(file);
    return target === null || under(target) || under(path.resolve(file));
  };
}

/**
 * Action translator passed to wireGate. Maps multis tool names to bareguard's
 * canonical types (bash, read). bareguard 0.4.1+ reads cmd/path out of
 * action.args directly via fallback, so we keep the verbatim args form — no
 * field hoisting. Path is expanded + symlink-resolved in args so fs.deny sees
 * the real absolute path.
 */
function makeActionTranslator(defaultTranslator) {
  return function multisActionTranslator(toolName, args, ctx) {
    const _ctx = ctx ?? null;
    if (toolName === 'exec') {
      return { type: 'bash', args, _ctx };
    }
    if (toolName === 'read_file' || toolName === 'send_file') {
      return resolveFsPath({ type: 'read', args: { ...args, path: expandHome(args?.path || '') }, _ctx });
    }
    if (toolName === 'grep_files' || toolName === 'find_files') {
      return resolveFsPath({ type: 'read', args: { ...args, path: expandHome(args?.path || '~') }, _ctx });
    }
    return defaultTranslator(toolName, args, _ctx);
  };
}

/**
 * Owner-bypass closure. multis' rule: non-owners can't touch shell tools.
 * Returns null (continue) or a deny string. Layered as a pre-check before
 * wireGate's policy.
 */
function ownerCheck(toolName, ctx) {
  const shellTools = new Set(['exec', 'read_file', 'send_file', 'grep_files', 'find_files']);
  if (!ctx?.isOwner && shellTools.has(toolName)) {
    return 'This tool requires owner privileges.';
  }
  return null;
}

/**
 * Synchronous accessor used by tests that build Gate config without async setup.
 * Returns the same translator wireGate would use internally given the same
 * defaultTranslator — useful for unit-asserting the translation.
 */
function translateAction(toolName, args, ctx, defaultTranslator = (n, a, c) => ({ type: n, args: a, _ctx: c ?? null })) {
  return makeActionTranslator(defaultTranslator)(toolName, args, ctx);
}

/**
 * Load governance.json from disk; empty defaults ONLY if the file is missing (ENOENT).
 * An unreadable or unparseable file throws GovernanceConfigError (fail closed, readable).
 */
function loadGovernance() {
  const file = PATHS.governance();
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    // Only a missing file falls back to the empty (deny-everything) governance.
    if (err.code === 'ENOENT') return { commands: { allowlist: [], denylist: [] }, paths: { allowed: [], denied: [] } };
    throw new GovernanceConfigError(`governance.json: cannot read ${file}: ${err.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    // A file that exists but does not parse must not silently become "deny everything".
    throw new GovernanceConfigError(`governance.json: ${file} is not valid JSON: ${err.message}`);
  }
}

const _seeding = new Map(); // budget file → in-flight seed

/** True if `file` holds parseable JSON. */
function isJsonFile(file) {
  try { JSON.parse(fs.readFileSync(file, 'utf8')); return true; } catch { return false; }
}

/**
 * With the budget file missing or corrupt, bareguard rebuilds spend AND toolRounds from
 * the whole audit log, so the Gate that does it starts with every past tool call counted
 * against max_tool_rounds. Let a throwaway Gate do that rebuild (it writes the file);
 * the run's own Gate then only reads the spend.
 */
function seedBudgetFile(Gate, cfg) {
  const file = cfg.budget.sharedFile;
  if (!_seeding.has(file)) {
    _seeding.set(file, new Gate(cfg).init().finally(() => _seeding.delete(file)));
  }
  return _seeding.get(file);
}

/**
 * Startup check: load governance.json and dry-construct a fileless Gate from it (no I/O, no
 * init), so a bad entry or a symlinked scope root throws a GovernanceConfigError here, once,
 * with the entry named. Same builder + constructor createGate uses, so they cannot disagree.
 */
async function checkGovernance(config) {
  const { bareguard } = await loadDeps();
  const cfg = buildGateConfig({ governance: loadGovernance(), security: config?.security, llm: config?.llm, audit: { path: null } });
  try {
    new bareguard.Gate(cfg);
  } catch (err) {
    throw new GovernanceConfigError(`governance.json rejected by bareguard: ${err.message}`);
  }
}

/**
 * Create a Gate for the multis process. Shared budget + audit across all chats.
 *
 * @param {object} opts
 * @param {object} opts.config       multis config (security, llm, ...)
 * @param {Function} [opts.humanPrompt]  async (event) => { decision, reason?, newCap? }
 * @param {string} [opts.auditPath]  override audit file (default: ~/.multis/logs/gate.jsonl)
 * @param {string} [opts.budgetFile] override shared budget (default: ~/.multis/run/budget.json)
 * @param {boolean} [opts.fileless]  test mode — audit in memory, no fs writes
 * @returns {Promise<{gate, policy, onLlmResult, onToolResult, filterTools, HaltError}>}
 */
async function createGate(opts = {}) {
  const { bareguard, wireGate, defaultTranslator } = await loadDeps();
  const { Gate } = bareguard;
  const { HaltError } = require('bare-agent');

  const governance = opts.governance || loadGovernance();

  const auditPath = opts.fileless
    ? null  // explicit null → fileless in-memory (bareguard 0.4 B4)
    : (opts.auditPath || path.join(getMultisDir(), 'logs', 'gate.jsonl'));

  // Every run has its own Gate, so a cost cap accumulates in the shared budget file. A
  // fileless caller passes its own file if the spend must outlive this Gate.
  const budgetFile = opts.fileless
    ? opts.budgetFile
    : (opts.budgetFile || path.join(getMultisDir(), 'run', 'budget.json'));

  const cfg = buildGateConfig({
    governance,
    security: opts.config?.security,
    llm: opts.config?.llm,
    audit: { path: auditPath },
    budget: {
      maxCostUsd: opts.config?.security?.max_cost_per_run,
      sharedFile: budgetFile,
      failClosedOnUnpriced: opts.config?.security?.fail_closed_on_unpriced !== false,
    },
  });

  // humanChannel — collapses every ask/halt into one callback. Routes back to
  // the originating chat via event.action._ctx.chatId (bareguard 0.4 contract).
  cfg.humanChannel = async (event) => {
    if (!opts.humanPrompt) {
      return { decision: 'deny', reason: 'no humanPrompt registered' };
    }
    try {
      return await opts.humanPrompt(event);
    } catch (err) {
      return { decision: 'deny', reason: `humanPrompt threw: ${err.message}` };
    }
  };

  if (opts.config?.security?.checkpoint_timeout) {
    cfg.humanChannelTimeoutMs = opts.config.security.checkpoint_timeout * 1000;
  }

  if (cfg.budget?.sharedFile && !isJsonFile(cfg.budget.sharedFile)) {
    await seedBudgetFile(Gate, cfg);
  }

  let gate;
  try {
    gate = new Gate(cfg);
  } catch (err) {
    // bareguard validates scopes at construct (e.g. a symlinked scope root); say which file.
    throw new GovernanceConfigError(`governance.json rejected by bareguard: ${err.message}`);
  }
  await gate.init();

  const wired = wireGate(gate, {
    actionTranslator: makeActionTranslator(defaultTranslator),
  });

  // Severity classification (destructive/catastrophic) moved to the M9 core
  // (classifyEffectiveSeverity); the gate keeps only the deterministic Axis-A floor.
  const recordDeny = async (toolName, args, ctx, phase, reason) => {
    try {
      const action = makeActionTranslator(defaultTranslator)(toolName, args, ctx);
      await gate.record(action, { phase, reason });
    } catch { /* audit write must not break the deny path */ }
  };

  // Thin Axis-A floor (M9 increment 3). The exec severity CEREMONY (PIN /
  // PIN+CONFIRM) used to live here, ahead of wireGate.policy; it now lives ONCE in
  // the M9 governed core (runGovernedAction), reached by the LLM door via the
  // wrapped tool execute and by the slash door directly — so both doors ceremony
  // through the same code. This policy is what bare-agent's Loop calls before each
  // tool: it keeps only the deterministic floor — the owner-bypass (non-owners get
  // no shell tool) + wireGate.policy (bareguard's allowlist/fs.deny/content/secrets/
  // budget + the maxToolRounds HaltError). Because bash.allow now ∪ the denylist, a
  // destructive command PASSES this floor (not walled) and the core's classifier +
  // ceremony gate it on execute. wireGate.policy throws HaltError on halt severity
  // (caught by Loop) and returns deny strings verbatim on action severity.
  // Non-owner attempts are recorded so a denial isn't silent.
  const policy = async (toolName, args, ctx) => {
    const ownerDeny = ownerCheck(toolName, ctx);
    if (ownerDeny) {
      await recordDeny(toolName, args, ctx, 'denied-owner', ownerDeny);
      return ownerDeny;
    }
    return wired.policy(toolName, args, ctx);
  };

  return {
    gate,
    policy,
    // Axis-A only — bareguard's deterministic floor (allowlist/denylist, fs.deny,
    // content patterns, budget, always-ask flags), WITHOUT the multis owner-check
    // or exec 3-tier ceremony that `policy` composes on top. The M9 governed core
    // runs this as its `floor` dep so the slash door enforces the same boundary the
    // LLM door gets, while the ceremony lives once in the core (no double-ceremony).
    floorPolicy: wired.policy,
    onLlmResult: wired.onLlmResult,
    onToolResult: wired.onToolResult,
    filterTools: wired.filterTools,
    // The command denylist rides into the M9 core's shell-severity classifier
    // (classifyEffectiveSeverity → classifyShellSeverity → classifyCommand as
    // extraDestructive). Surface it here so the single governed core feeds the SAME
    // list to bareguard that the LLM-path and slash-path both classify against.
    denylist: governance?.commands?.denylist || [],
    // The same list fs.deny gets, for the search tools to filter their results with.
    deniedPaths: cfg.fs?.deny || [],
    HaltError,
  };
}

module.exports = {
  createGate,
  buildGateConfig,
  translateAction,
  deniedPathMatcher,
  ownerCheck,
  loadGovernance,
  makeActionTranslator,
  validateGovernance,
  checkGovernance,
  GovernanceConfigError,
  classifyShellSeverity,
  matchesAskEscalation,
};
