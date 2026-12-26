const { Telegraf } = require('telegraf');
const { Platform } = require('./base');
const { Message } = require('./message');
const { logAudit } = require('../governance/audit');

const MAX_TEXT = 4096; // Telegram rejects a longer message outright

/** Cut at the last newline that fits, else the last space, else mid-word. */
function splitText(text) {
  if (text.length <= MAX_TEXT) return [text];
  const pieces = [];
  while (text.length > MAX_TEXT) {
    let cut = text.lastIndexOf('\n', MAX_TEXT);
    if (cut < 0) cut = text.lastIndexOf(' ', MAX_TEXT);
    let next = cut + 1; // the newline or space itself is dropped
    if (cut < 0) {
      // A hard cut must not separate the two halves of a surrogate pair.
      cut = /[\uD800-\uDBFF]/.test(text[MAX_TEXT - 1]) ? MAX_TEXT - 1 : MAX_TEXT;
      next = cut;
    }
    pieces.push(text.slice(0, cut));
    text = text.slice(next);
  }
  pieces.push(text);
  return pieces.filter((p) => p.trim());
}

/**
 * Telegram platform adapter.
 * Wraps Telegraf bot, converts ctx to normalized Message objects.
 */
class TelegramPlatform extends Platform {
  constructor(config) {
    super('telegram', config);
    const token = config.platforms?.telegram?.bot_token || config.telegram_bot_token;
    if (!token) {
      throw new Error('Telegram bot token is required');
    }
    this.bot = new Telegraf(token);
  }

  async start() {
    // Wire up raw message handler that converts to Message objects
    this.bot.on('message', async (ctx) => {
      if (!this._messageCallback) return;

      // Drop stale messages (e.g. queued during hibernate/sleep)
      const msgAge = Date.now() / 1000 - ctx.message.date;
      if (msgAge > 120) return;

      // Handle document uploads separately
      if (ctx.message.document) {
        await this._handleDocument(ctx);
        return;
      }

      const text = ctx.message.text;
      if (!text) return;

      const msg = new Message({
        id: ctx.message.message_id,
        platform: 'telegram',
        chatId: ctx.chat.id,
        chatName: ctx.chat.title || ctx.chat.first_name || '',
        senderId: ctx.from.id,
        senderName: ctx.from.username || ctx.from.first_name || '',
        isSelf: false,
        text,
        raw: ctx,
      });

      // Fire-and-forget — do NOT await. An inline ceremony (PIN/approval) suspends
      // the router waiting for the user's *next* message; awaiting here would block
      // Telegraf's poll loop from fetching that reply until handlerTimeout (90s),
      // deadlocking the ceremony. Beeper's independent poll loop never had this; the
      // doc-upload path below (and Beeper) already dispatch without awaiting.
      this._messageCallback(msg, this).catch((err) => {
        console.error('Telegram handler error:', err.message);
        logAudit({ action: 'error', platform: 'telegram', error: err.message });
      });
    });

    this.bot.catch((err, ctx) => {
      console.error('Telegram error:', err.message);
      logAudit({ action: 'error', platform: 'telegram', error: err.message });
    });

    this.bot.launch({ dropPendingUpdates: true }).catch(err => {
      console.error('Telegram: launch error:', err.message);
    });
    console.log('Telegram: bot started');
  }

  async stop() {
    this.bot.stop('shutdown');
  }

  async send(chatId, text) {
    // In order, one at a time. A failed piece fails the send; a retry starts from the first.
    for (const piece of splitText(text)) await this.bot.telegram.sendMessage(chatId, piece);
  }

  async sendFile(chatId, filePath, caption) {
    const fs = require('fs');
    const source = fs.createReadStream(filePath);
    const filename = require('path').basename(filePath);
    await this.bot.telegram.sendDocument(chatId, { source, filename }, caption ? { caption } : {});
  }

  /**
   * Handle document uploads - Telegram-specific (downloads file, indexes).
   * Calls the message callback with a special document Message.
   */
  async _handleDocument(ctx) {
    // Create message for auth check, then handle doc inline
    const msg = new Message({
      id: ctx.message.message_id,
      platform: 'telegram',
      chatId: ctx.chat.id,
      chatName: ctx.chat.title || '',
      senderId: ctx.from.id,
      senderName: ctx.from.username || ctx.from.first_name || '',
      isSelf: false,
      text: ctx.message.caption || '',
      raw: ctx,
    });
    msg._document = ctx.message.document;
    msg._telegram = ctx.telegram;

    this._messageCallback(msg, this);
  }
}

module.exports = { TelegramPlatform };
