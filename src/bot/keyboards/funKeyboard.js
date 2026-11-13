const { Markup } = require('telegraf');

// Игры добавляются сюда по мере реализации (см. tools/fun/games/*).
const FUN_GAME_ITEMS = [
  ['🔢 Угадай число', 'guessNumber'],
  ['❌⭕ Крестики-нолики', 'ticTacToe'],
  ['🪢 Виселица', 'hangman'],
  ['🧠 Викторина', 'trivia'],
  ['🏙 Города', 'cities'],
  ['🃏 Блэкджек', 'blackjack'],
  ['🎰 Слот-машина', 'slotMachine'],
  ['🧠 Правда или действие', 'truthOrDare'],
];

const FUN_TOOL_ITEMS = [
  ['🐱 Случайный котик', 'randomCat'],
  ['🗑 Случайный товар (Anycrap)', 'anycrap'],
  ['🙈 Случайная отмазка', 'excuser'],
  ['🥱 Бесполезный факт', 'uselessFact'],
  ['🏷 Скидки в Steam', 'steamSales'],
  ['🎮 Epic Games: раздачи и скидки', 'epicGames'],
  // Meme Generator и Demotivator переехали в раздел Images.
];

function getFunMenuKeyboard() {
  const rows = [
    ...FUN_GAME_ITEMS.map(([label, key]) => [Markup.button.callback(label, `fun:tool:${key}`)]),
    ...FUN_TOOL_ITEMS.map(([label, key]) => [Markup.button.callback(label, `fun:tool:${key}`)]),
  ];
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { FUN_GAME_ITEMS, FUN_TOOL_ITEMS, getFunMenuKeyboard };
