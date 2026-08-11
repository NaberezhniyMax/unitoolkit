const { backOnly } = require('../../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');
const { editGameMessage, deleteUserMessage, gameOverKeyboard, randomInt } = require('../common/gameMessage');
const { getList } = require('../../../../utils/contentStore');

const TOOL_NAME = 'hangman';
const TITLE = '🪢 *Виселица*';
const MAX_WRONG = 6;

// Словарь слов читается из data/content-hangmanWords.json через contentStore (стартовые
// значения — content/hangmanWords.js), а не зашит в код — можно редактировать через
// Admin Panel → Контент без перезапуска бота.
function getWords() {
  return getList('hangmanWords');
}

const STAGES = [
  '```\n ______\n|      \n|      \n|      \n|      \n|_____\n```',
  '```\n ______\n|    | \n|      \n|      \n|      \n|_____\n```',
  '```\n ______\n|    | \n|    O \n|      \n|      \n|_____\n```',
  '```\n ______\n|    | \n|    O \n|    | \n|      \n|_____\n```',
  '```\n ______\n|    | \n|    O \n|   /| \n|      \n|_____\n```',
  '```\n ______\n|    | \n|    O \n|   /|\\\n|      \n|_____\n```',
  '```\n ______\n|    | \n|    O \n|   /|\\\n|   / \\\n|_____\n```',
];

// Полноширинный символ "＿" используется вместо обычного "_" — легаси-Markdown Telegram
// трактует одинарные "_" как маркеры курсива, и при нечётном количестве непарных
// подчёркиваний в строке (типичная ситуация для маски слова) editMessageText падает с
// ошибкой "can't parse entities: Can't find end of the entity...". Полноширинный символ
// выглядит как подчёркивание, но не является спецсимволом Markdown.
const BLANK_CHAR = '＿';

function maskedWord(word, guessed) {
  return word.split('').map((ch) => (guessed.includes(ch) ? ch.toUpperCase() : BLANK_CHAR)).join(' ');
}

function renderState({ word, guessed, wrong }) {
  const guessedList = guessed.length ? guessed.join(', ') : '—';
  return `${TITLE}\n\n${STAGES[wrong]}\n\n${maskedWord(word, guessed)}\n\nОшибок: ${wrong}/${MAX_WRONG}\nИспользованные буквы: ${guessedList}\n\nОтправь одну букву.`;
}

async function startGame(ctx) {
  const words = getWords();
  const word = words[randomInt(0, words.length - 1)];
  const messageId = ctx.callbackQuery.message.message_id;
  const state = { word, guessed: [], wrong: 0, messageId };

  setAwaitingInput(ctx, TOOL_NAME, 'guessing', state);
  await ctx.editMessageText(renderState(state), { parse_mode: 'Markdown', ...backOnly('fun:home') });
}

async function handleTextInput(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  const { word, guessed, wrong, messageId } = awaiting.params;

  await deleteUserMessage(ctx);

  const letter = String(text).trim().toLowerCase().charAt(0);

  if (!/^[а-яё]$/.test(letter)) {
    await editGameMessage(ctx, messageId, `${renderState(awaiting.params)}\n\n⚠️ Отправьте одну русскую букву.`, {
      ...backOnly('fun:home'),
    });
    return;
  }

  if (guessed.includes(letter)) {
    await editGameMessage(ctx, messageId, `${renderState(awaiting.params)}\n\n⚠️ Эта буква уже была.`, {
      ...backOnly('fun:home'),
    });
    return;
  }

  const newGuessed = [...guessed, letter];
  const newWrong = word.includes(letter) ? wrong : wrong + 1;
  const newState = { word, guessed: newGuessed, wrong: newWrong, messageId };

  const isWin = word.split('').every((ch) => newGuessed.includes(ch));
  const isLose = newWrong >= MAX_WRONG;

  if (isWin) {
    clearAwaitingInput(ctx);
    await editGameMessage(
      ctx,
      messageId,
      `${TITLE}\n\n${STAGES[newWrong]}\n\n🎉 Ты угадал слово: *${word.toUpperCase()}*!`,
      gameOverKeyboard('fun:tool:hangman'),
    );
    return;
  }

  if (isLose) {
    clearAwaitingInput(ctx);
    await editGameMessage(
      ctx,
      messageId,
      `${TITLE}\n\n${STAGES[newWrong]}\n\n💀 Не повезло. Загаданное слово: *${word.toUpperCase()}*.`,
      gameOverKeyboard('fun:tool:hangman'),
    );
    return;
  }

  setAwaitingInput(ctx, TOOL_NAME, 'guessing', newState);
  await editGameMessage(ctx, messageId, renderState(newState), { ...backOnly('fun:home') });
}

function registerActions(bot) {
  bot.action('fun:tool:hangman', async (ctx) => {
    await ctx.answerCbQuery();
    await startGame(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
