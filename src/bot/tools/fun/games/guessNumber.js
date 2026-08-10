const { backOnly } = require('../../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');
const { editGameMessage, deleteUserMessage, gameOverKeyboard, randomInt } = require('../common/gameMessage');

const TOOL_NAME = 'guessNumber';
const TITLE = '🔢 *Угадай число*';
const MIN = 1;
const MAX = 100;
const MAX_ATTEMPTS = 7;

function renderPrompt(attemptsLeft) {
  return `${TITLE}\n\nЯ загадал число от ${MIN} до ${MAX}.\nУ тебя ${MAX_ATTEMPTS} попыток (осталось: ${attemptsLeft}).\n\nОтправь число в чат.`;
}

async function startGame(ctx) {
  const target = randomInt(MIN, MAX);
  const messageId = ctx.callbackQuery.message.message_id;

  setAwaitingInput(ctx, TOOL_NAME, 'guessing', { target, attemptsLeft: MAX_ATTEMPTS, messageId });

  await ctx.editMessageText(renderPrompt(MAX_ATTEMPTS), {
    parse_mode: 'Markdown',
    ...backOnly('fun:home'),
  });
}

async function handleTextInput(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  const { target, messageId } = awaiting.params;
  let { attemptsLeft } = awaiting.params;

  await deleteUserMessage(ctx);

  const guess = Number.parseInt(String(text).trim(), 10);

  if (Number.isNaN(guess) || guess < MIN || guess > MAX) {
    await editGameMessage(ctx, messageId, `${renderPrompt(attemptsLeft)}\n\n⚠️ Введите целое число от ${MIN} до ${MAX}.`, {
      ...backOnly('fun:home'),
    });
    return;
  }

  if (guess === target) {
    clearAwaitingInput(ctx);
    await editGameMessage(
      ctx,
      messageId,
      `${TITLE}\n\n🎉 Верно! Число было *${target}*.\nПопыток осталось: ${attemptsLeft}.`,
      gameOverKeyboard('fun:tool:guessNumber'),
    );
    return;
  }

  attemptsLeft -= 1;

  if (attemptsLeft <= 0) {
    clearAwaitingInput(ctx);
    await editGameMessage(
      ctx,
      messageId,
      `${TITLE}\n\n💀 Попытки закончились. Я загадал *${target}*.`,
      gameOverKeyboard('fun:tool:guessNumber'),
    );
    return;
  }

  const hint = guess < target ? '⬆️ Больше' : '⬇️ Меньше';
  setAwaitingInput(ctx, TOOL_NAME, 'guessing', { target, attemptsLeft, messageId });
  await editGameMessage(ctx, messageId, `${renderPrompt(attemptsLeft)}\n\nТы написал ${guess}. ${hint}!`, {
    ...backOnly('fun:home'),
  });
}

function registerActions(bot) {
  bot.action('fun:tool:guessNumber', async (ctx) => {
    await ctx.answerCbQuery();
    await startGame(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
