/**
 * Scheduler integration — wraps bareagent Scheduler for /remind, /cron, /jobs, /cancel.
 * Jobs persist to ~/.multis/data/scheduler.json.
 */

const path = require('path');
const { Scheduler } = require('bare-agent');
const { getMultisDir } = require('../config');

let _scheduler = null;

/**
 * Get or create the singleton scheduler.
 * @param {Function} onTick — async (job) => void, called when a job fires
 * @returns {Scheduler}
 */
function getScheduler(onTick) {
  if (!_scheduler) {
    _scheduler = new Scheduler({
      file: path.join(getMultisDir(), 'data', 'scheduler.json'),
      interval: 60000,
      onError: (err, job) => console.error(`[scheduler] Job ${job.id} error: ${err.message}`),
    });
  }
  // Outside the block: a /jobs before initScheduler creates it unstarted. start() is idempotent.
  if (onTick) _scheduler.start((job) => onTick(unpackJob(job)));
  return _scheduler;
}

/**
 * bare-agent's Scheduler persists only type/schedule/action, so multis' own fields
 * (action text, agentic, chatId, platformName) travel inside `action`. Flatten them.
 * A job with a string action (written before this) is returned as is: it has no chat.
 */
function unpackJob(job) {
  return job.action && typeof job.action === 'object' ? { ...job, ...job.action } : job;
}

/**
 * Parse /remind args: "<duration> <action>"
 * Duration: 1m, 5m, 30m, 1h, 2h, 1d, etc.
 * @returns {{ schedule: string, action: string } | null}
 */
function parseRemind(args) {
  if (!args) return null;
  const match = args.match(/^(\d+[smhd])\s+(.+)$/i);
  if (!match) return null;
  let action = match[2];
  const agentic = action.includes('--agent');
  if (agentic) action = action.replace(/\s*--agent\s*/, ' ').trim();
  if (!action.trim()) return null;
  // The Scheduler only takes lowercase units; the action text keeps its case.
  return { schedule: match[1].toLowerCase(), action, agentic };
}

/**
 * Parse /cron args: "<cron-expression> <action>"
 * Cron: 5 space-separated fields + action text.
 * @returns {{ schedule: string, action: string } | null}
 */
function parseCron(args) {
  if (!args) return null;
  // Cron has 5 fields: min hour dom month dow
  const match = args.match(/^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/);
  if (!match) return null;
  let action = match[2];
  const agentic = action.includes('--agent');
  if (agentic) action = action.replace(/\s*--agent\s*/, ' ').trim();
  if (!action.trim()) return null;
  return { schedule: match[1], action, agentic };
}

/**
 * Format a job for display.
 */
function formatJob(job) {
  const type = job.type === 'recurring' ? 'recurring' : 'one-shot';
  const agent = job.agentic ? ' [agent]' : '';
  // bare-agent marks a recurring job 'failed' when it cannot be rescheduled.
  const failed = job.status === 'failed' ? ` [failed: will not run again, remove with /cancel ${job.id}]` : '';
  const waiting = !job.failedAt ? '' : job.unsent ? ' [waiting to be re-sent]' : ' [not run yet, will retry]';
  return `[${job.id}] ${type} | ${job.schedule} | ${job.action}${agent}${failed}${waiting}`;
}

module.exports = { getScheduler, unpackJob, parseRemind, parseCron, formatJob };
