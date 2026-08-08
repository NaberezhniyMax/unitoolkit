const { Markup } = require('telegraf');
const crypto = require('crypto');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'hashGenerator';
const TITLE = '🔑 *Hash Generator*';
const ALGORITHMS = ['md5', 'sha1', 'sha256', 'sha512'];

function algorithmMenuKeyboard() {
  const rows = ALGORITHMS.map((algo) => [Markup.button.callback(algo.toUpperCase(), `hash:algo:${algo}`)]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:developer')]);
  return Markup.inlineKeyboard(rows);
}

async function showAlgorithmMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE}\n\nВыберите алгоритм хеширования:`, {
    parse_mode: 'Markdown',
    ...algorithmMenuKeyboard(),
  });
}

async function askForText(ctx, algo) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitText', { algo });
  await ctx.editMessageText(`${TITLE}\n\nАлгоритм: *${algo.toUpperCase()}*\n\n✏️ Отправьте текст для хеширования:`, {
    parse_mode: 'Markdown',
    ...backOnly('dev:tool:hash'),
  });
}

function computeHash(algo, text) {
  return crypto.createHash(algo).update(text, 'utf8').digest('hex');
}

async function showResult(ctx, algo, text) {
  let hash;
  try {
    hash = computeHash(algo, text);
  } catch (err) {
    clearAwaitingInput(ctx);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось вычислить хеш. Попробуйте другой текст.`, {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    });
    return;
  }
  clearAwaitingInput(ctx);
  await ctx.reply(`${TITLE}\n\n✅ ${algo.toUpperCase()}:\n\`\`\`\n${hash}\n\`\`\``, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

function registerActions(bot) {
  bot.action('dev:tool:hash', async (ctx) => {
    await ctx.answerCbQuery();
    await showAlgorithmMenu(ctx);
  });

  ALGORITHMS.forEach((algo) => {
    bot.action(`hash:algo:${algo}`, async (ctx) => {
      await ctx.answerCbQuery();
      await askForText(ctx, algo);
    });
  });
}

async function handleTextInput(ctx, text) {
  const { params } = ctx.session.awaitingInput;
  await showResult(ctx, params.algo, text);
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
