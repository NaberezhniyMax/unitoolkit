const { Markup } = require('telegraf');
const crypto = require('crypto');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'passwordGenerator';
const TITLE = '🔒 *Password Generator*';
const LENGTHS = [8, 12, 16, 24, 32];
const CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()-_=+';

function lengthMenuKeyboard() {
  const rows = LENGTHS.map((len) => [Markup.button.callback(`${len} символов`, `password:length:${len}`)]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:developer')]);
  return Markup.inlineKeyboard(rows);
}

async function showLengthMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE}\n\nВыберите длину пароля:`, {
    parse_mode: 'Markdown',
    ...lengthMenuKeyboard(),
  });
}

function generatePassword(length) {
  const bytes = crypto.randomBytes(length);
  let password = '';
  for (let i = 0; i < length; i += 1) {
    password += CHARSET[bytes[i] % CHARSET.length];
  }
  return password;
}

async function showResult(ctx, length) {
  const password = generatePassword(length);
  await ctx.editMessageText(`${TITLE}\n\n✅ Пароль (${length} симв.):\n\`\`\`\n${password}\n\`\`\``, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

function registerActions(bot) {
  bot.action('dev:tool:password', async (ctx) => {
    await ctx.answerCbQuery();
    await showLengthMenu(ctx);
  });

  LENGTHS.forEach((length) => {
    bot.action(`password:length:${length}`, async (ctx) => {
      await ctx.answerCbQuery();
      await showResult(ctx, length);
    });
  });
}

module.exports = { TOOL_NAME, registerActions };
