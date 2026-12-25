const { loadConfig, ensureMultisDir, PATHS } = require('./config');
const { logAudit } = require('./governance/audit');
const { checkGovernance } = require('./governance/gate');
const { createMessageRouter } = require('./bot/handlers');
const { TelegramPlatform } = require('./platforms/telegram');
const { BeeperPlatform } = require('./platforms/beeper');
const { cleanupLogs } = require('./maintenance/cleanup');
const context = require('./context');
const { RateLimiter } = require('./security/rate-limit');
const { makeWriteGate } = require('./security/write-gate');
const fs = require('fs');
const path = require('path');

async function main() {
  ensureMultisDir();
  const config = loadConfig();

  // Fail closed and readable on a bad governance.json (e.g. a relative or regex path entry):
  // refuse to start, naming the entry, instead of an "invalid bareguard config" error in chat.
  try {
    await checkGovernance(config);
  } catch (err) {
    console.error(err.message);
    logAudit({ action: 'governance_invalid', error: err.message });
    process.exit(1);
  }

  // Same, for the memory db: litectx would open an unwritable one and lose every write.
  try {
    context.checkDataStore();
  } catch (err) {
    console.error(err.message);
    try { logAudit({ action: 'data_store_unwritable', error: err.message }); } catch { /* logs unwritable too */ }
    process.exit(1);
  }

  console.log(`multis v${require('../package.json').version}`);
  console.log(`Pairing code: ${config.pairing_code}`);
  console.log(`Paired users: ${config.allowed_users.length}`);
  console.log(`LLM provider: ${config.llm.provider}`);

  // Bring up litectx (process-wide doc + memory store) before the router/platforms.
  // embeddings: semantic recall (R4) on unless config.memory.semantic === false (loads a model ~2s).
  // Write-side guard: a DEDICATED limiter (separate from the reply limiter — consume()
  // mutates, so sharing double-counts) bounds how many rows a single contact can make
  // us store. Wired into litectx's writeGate slot so EVERY store write passes it; only
  // customer episodes (meta.writer) are counted, owner/facts/docs/promotions are exempt.
  const wlCfg = config.security?.write_limit || {};
  const writeGate = wlCfg.enabled === false ? undefined : makeWriteGate({
    limiter: new RateLimiter({ burstPerMin: wlCfg.burst_per_min, dailyPerSender: wlCfg.daily_per_sender }),
    audit: logAudit,
  });
  await context.init({
    documents: config.documents,
    embeddings: config.memory?.semantic !== false,
    episodeWindowDays: config.memory?.episode_window_days, // litectx 0.25.0 episode retention+promotion window (default 90)
    writeGate,
  });
  context.setBounds(config.documents);

  const handler = createMessageRouter(config);
  const platforms = [];

  // Telegram — enabled by default (backward compat)
  if (config.platforms?.telegram?.enabled !== false) {
    try {
      const telegram = new TelegramPlatform(config);
      telegram.onMessage(handler);
      handler.registerPlatform('telegram', telegram);
      platforms.push(telegram);
    } catch (err) {
      console.error(`Telegram: ${err.message}`);
    }
  }

  // Beeper — opt-in
  if (config.platforms?.beeper?.enabled) {
    try {
      const beeper = new BeeperPlatform(config);
      beeper.onMessage(handler);
      handler.registerPlatform('beeper', beeper);
      platforms.push(beeper);
    } catch (err) {
      console.error(`Beeper: ${err.message}`);
    }
  }

  if (platforms.length === 0) {
    console.error('No platforms configured. Set up at least one platform.');
    process.exit(1);
  }

  logAudit({ action: 'bot_start', platforms: platforms.map(p => p.name), paired_users: config.allowed_users.length });

  for (const p of platforms) {
    const ok = await p.start();
    if (ok === false && p.name === 'beeper') {
      console.warn('⚠ Beeper Desktop not reachable. Start Beeper Desktop and restart multis.');
    }
  }

  console.log(`Running on: ${platforms.map(p => p.name).join(', ')}`);

  // After start(): the first tick runs at once, and overdue jobs need a connected platform.
  handler.initScheduler();

  // Write PID file for daemon management
  const pidDir = path.dirname(PATHS.pid());
  if (!fs.existsSync(pidDir)) fs.mkdirSync(pidDir, { recursive: true });
  fs.writeFileSync(PATHS.pid(), String(process.pid));

  // Run cleanup on startup. Memory retention is enforced at write time via
  // per-row expiresAt (admin rows live longer — see capture.js); purge() just
  // reclaims whatever has expired. Log files are pruned separately by age.
  try {
    const logResult = cleanupLogs(config.memory?.log_retention_days || 30);
    const purged = await context.purge();
    if (logResult.deleted > 0 || purged > 0) {
      console.log(`Cleanup: ${logResult.deleted} old logs, ${purged} expired memory rows removed`);
    }
  } catch (err) {
    console.warn(`Cleanup warning: ${err.message}`);
  }

  // Schedule daily cleanup
  const DAILY_MS = 24 * 60 * 60 * 1000;
  setInterval(() => {
    (async () => {
      try {
        cleanupLogs(config.memory?.log_retention_days || 30);
        await context.purge();
      } catch (err) {
        console.warn(`Scheduled cleanup error: ${err.message}`);
      }
    })();
  }, DAILY_MS);

  // Graceful shutdown
  const shutdown = async (signal) => {
    console.log(`\nShutting down (${signal})...`);
    logAudit({ action: 'bot_stop', reason: signal });
    // Remove PID file
    try { fs.unlinkSync(PATHS.pid()); } catch { /* ignore */ }
    for (const p of platforms) {
      await p.stop();
    }
    process.exit(0);
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  // Catch unhandled errors so daemon doesn't die silently
  process.on('unhandledRejection', (err) => {
    console.error('Unhandled rejection:', err?.message || err);
    logAudit({ action: 'unhandled_rejection', error: String(err?.message || err) });
  });
  process.on('uncaughtException', (err) => {
    console.error('Uncaught exception:', err?.message || err);
    logAudit({ action: 'uncaught_exception', error: String(err?.message || err) });
    // uncaughtException: process state may be corrupt, exit after logging
    process.exit(1);
  });
}

main().catch(err => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
