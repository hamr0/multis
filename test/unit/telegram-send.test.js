/**
 * TelegramPlatform.send splits what Telegram would reject. The real platform;
 * only the Bot API call is replaced, and it rejects what the real one rejects.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const { TelegramPlatform } = require('../../src/platforms/telegram');

function telegram() {
  const platform = new TelegramPlatform({ telegram_bot_token: '1:test' });
  const sent = [];
  platform.bot.telegram.sendMessage = async (chatId, text) => {
    if (text.length > 4096) throw new Error('400: Bad Request: message is too long');
    if (!text.trim()) throw new Error('400: Bad Request: message text is empty');
    sent.push(text);
  };
  return { platform, sent };
}

async function pieces(text) {
  const { platform, sent } = telegram();
  await platform.send('c', text);
  return sent;
}

const a = (n) => 'a'.repeat(n);
const b = (n) => 'b'.repeat(n);

describe('TelegramPlatform.send', () => {
  it('sends 4096 characters as one message, untouched', async () => {
    const text = `  ${a(4092)}\n\n`;
    assert.deepStrictEqual(await pieces(text), [text]);
  });

  it('splits 4097 characters with no whitespace by a hard cut', async () => {
    assert.deepStrictEqual(await pieces(a(4097)), [a(4096), 'a']);
  });

  it('breaks at the last newline that fits, over a later space', async () => {
    assert.deepStrictEqual(await pieces(`${a(2000)}\n${a(1000)}\n${a(500)} ${b(1000)}`),
      [`${a(2000)}\n${a(1000)}`, `${a(500)} ${b(1000)}`]);
  });

  it('uses a newline that sits exactly after 4096 characters', async () => {
    assert.deepStrictEqual(await pieces(`${a(4096)}\n${b(10)}`), [a(4096), b(10)]);
  });

  it('breaks at the last space when there is no newline', async () => {
    assert.deepStrictEqual(await pieces(`${a(3000)} ${a(1000)} ${b(200)}`), [`${a(3000)} ${a(1000)}`, b(200)]);
  });

  it('never splits a surrogate pair', async () => {
    assert.deepStrictEqual(await pieces(`${a(4095)}\u{1F600}${b(3)}`), [a(4095), `\u{1F600}${b(3)}`]);
  });

  it('sends every piece in order and loses nothing', async () => {
    const text = 'word '.repeat(3000) + a(9000);
    const sent = await pieces(text);
    assert.strictEqual(sent.join('').replaceAll(' ', ''), text.replaceAll(' ', ''));
    assert.ok(sent.every((p) => p.length <= 4096), sent.map((p) => p.length).join(','));
  });

  it('sends no empty or whitespace-only piece made by the split', async () => {
    assert.deepStrictEqual(await pieces(`${a(4096)}\n \n`), [a(4096)]);
    assert.deepStrictEqual(await pieces(`\n${a(4096)}`), [a(4096)]);
  });
});
