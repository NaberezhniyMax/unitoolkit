const { Markup } = require('telegraf');
const { getList } = require('../../../../utils/contentStore');
const { randomInt } = require('../common/gameMessage');

const TOOL_NAME = 'truthOrDare';
const TITLE = '🧠 *Правда или действие*';

const MODE_LABELS = {
  truth: { emoji: '🙈', title: 'Правда', contentKey: 'truth' },
  dare: { emoji: '🔥', title: 'Действие', contentKey: 'dare' },
};

function pickRandom(items) {
  return items[randomInt(0, items.length - 1)];
}

function modeSelectKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('🙈 Правда', 'fun:tod:mode:truth'),
      Markup.button.callback('🔥 Действие', 'fun:tod:mode:dare'),
    ],
    [Markup.button.callback('🎲 Наугад', 'fun:tod:mode:random')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function promptKeyboard(mode) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔁 Ещё раз', `fun:tod:mode:${mode}`)],
    [Markup.button.callback('🔀 Сменить режим', 'fun:tool:truthOrDare')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function showModeSelect(ctx) {
  return ctx.editMessageText(`${TITLE}\n\nВыбери режим или доверься случаю:`, {
    parse_mode: 'Markdown',
    ...modeSelectKeyboard(),
  });
}

async function showQuestion(ctx, requestedMode) {
  const mode = requestedMode === 'random'
    ? (Math.random() < 0.5 ? 'truth' : 'dare')
    : requestedMode;

  const { emoji, title, contentKey } = MODE_LABELS[mode];
  const items = getList(contentKey);

  if (!items.length) {
    await ctx.editMessageText(
      `${TITLE}\n\n⚠️ Словарь «${title}» пуст. Добавьте вопросы через Admin Panel → Контент.`,
      { parse_mode: 'Markdown', ...modeSelectKeyboard() },
    );
    return;
  }

  const question = pickRandom(items);
  await ctx.editMessageText(`${TITLE}\n\n${emoji} *${title}*\n\n${question}`, {
    parse_mode: 'Markdown',
    ...promptKeyboard(mode),
  });
}

function registerActions(bot) {
  bot.action('fun:tool:truthOrDare', async (ctx) => {
    await ctx.answerCbQuery();
    await showModeSelect(ctx);
  });

  bot.action(/^fun:tod:mode:(truth|dare|random)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await showQuestion(ctx, ctx.match[1]);
  });
}

module.exports = { TOOL_NAME, registerActions };
