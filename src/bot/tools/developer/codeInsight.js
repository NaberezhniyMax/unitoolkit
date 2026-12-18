const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const virustotal = require('../../../services/virustotal');

const TOOL_NAME = 'codeInsight';
const TITLE = '🧬 *Code Insight*';
const TYPES = {
  decompiled: 'декомпилированный',
  disassembled: 'дизассемблированный',
};

function typeKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📄 Декомпилированный код', 'codeinsight:type:decompiled')],
    [Markup.button.callback('⚙️ Дизассемблированный код', 'codeinsight:type:disassembled')],
    [Markup.button.callback('⬅ Назад', 'main:developer')],
  ]);
}

async function showMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(
    `${TITLE}\n\nОписывает, что делает фрагмент декомпилированного или дизассемблированного кода (с упором на признаки вредоносного поведения). Анализ выполняет VirusTotal Code Insight.\n\nКакой код будете присылать?`,
    { parse_mode: 'Markdown', ...typeKeyboard() },
  );
}

async function askForCode(ctx, type) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitCode', { type });
  await ctx.editMessageText(
    `${TITLE}\n\n✏️ Отправьте ${TYPES[type]} код одним сообщением (до ${virustotal.CODE_MAX_CHARS} символов).`,
    { parse_mode: 'Markdown', ...backOnly('dev:tool:codeInsight') },
  );
}

/** Режим из Mini App: тип кода приходит параметром, а не кнопкой. */
function pickType(params) {
  return params && params.type === 'disassembled' ? 'disassembled' : 'decompiled';
}

async function handleTextInput(ctx, text) {
  const awaiting = ctx.session?.awaitingInput;
  const type = pickType(awaiting?.params);
  clearAwaitingInput(ctx);

  if (!virustotal.isConfigured()) {
    await ctx.reply(`${TITLE}\n\n🚧 Функция пока не настроена администратором.`, { parse_mode: 'Markdown', ...backOnly('main:developer') });
    return;
  }

  try {
    const result = await virustotal.analyseCode(ctx.from.id, text, type);
    // Ответ нейросети отправляем обычным текстом (без Markdown): в нём много кода и спецсимволов.
    const body = result.text.slice(0, 3800);
    await ctx.reply(`🧬 Code Insight\n\n${body}\n\nОсталось анализов на сегодня: ${result.left}`, backOnly('main:developer'));
  } catch (err) {
    const message = err instanceof virustotal.VtError ? err.message : 'Не удалось выполнить анализ. Попробуйте позже.';
    if (!(err instanceof virustotal.VtError)) console.error('codeInsight error:', err);
    await ctx.reply(`${TITLE}\n\n⚠️ ${message}`, { parse_mode: 'Markdown', ...backOnly('main:developer') });
  }
}

function registerActions(bot) {
  bot.action('dev:tool:codeInsight', async (ctx) => {
    await ctx.answerCbQuery();
    await showMenu(ctx);
  });
  Object.keys(TYPES).forEach((type) => {
    bot.action(`codeinsight:type:${type}`, async (ctx) => {
      await ctx.answerCbQuery();
      await askForCode(ctx, type);
    });
  });
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
