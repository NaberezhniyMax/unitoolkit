const { getSettingsBackKeyboard } = require('../../keyboards/settingsKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { addFeedback } = require('../../../utils/feedbackStore');

const TOOL_NAME = 'feedback';
const TITLE = '💬 *Feedback*';
const MAX_LENGTH = 2000;

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitText', {});
  await ctx.editMessageText(`${TITLE} \n\n Есть идеи или предложения?\n\n ✏️ Напишите отзыв, идею или сообщите о проблеме - я прочитаю каждое сообщение.`, {
    parse_mode: 'Markdown',
    ...getSettingsBackKeyboard(),
  });
}

function registerActions(bot) {
  bot.action('settings:feedback', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  clearAwaitingInput(ctx);

  const value = String(text || '').trim().slice(0, MAX_LENGTH);

  if (!value) {
    await ctx.reply(`${TITLE}\n\n⚠️ Отзыв не может быть пустым.`, { parse_mode: 'Markdown', ...getSettingsBackKeyboard() });
    return;
  }

  addFeedback({
    userId: ctx.from?.id,
    username: ctx.from?.username,
    firstName: ctx.from?.first_name,
    text: value,
  });

  await ctx.reply(`${TITLE}\n\n✅ Спасибо! Ваш отзыв сохранён.`, { parse_mode: 'Markdown', ...getSettingsBackKeyboard() });
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
