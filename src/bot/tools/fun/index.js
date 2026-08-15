const randomCat = require('./randomCat');
const anycrap = require('./anycrap');
const excuser = require('./excuser');
const uselessFact = require('./uselessFact');
const steamSales = require('./steamSales');
const epicGames = require('./epicGames');
// memeGenerator и demotivator переехали в раздел Images (bot/tools/media/) —
// см. media/index.js.
const guessNumber = require('./games/guessNumber');
const ticTacToe = require('./games/ticTacToe');
const hangman = require('./games/hangman');
const trivia = require('./games/trivia');
const cities = require('./games/cities');
const blackjack = require('./games/blackjack');
const slotMachine = require('./games/slotMachine');
const truthOrDare = require('./games/truthOrDare');

// Ключи должны совпадать с TOOL_NAME внутри каждого модуля —
// именно по этому ключу textInputRouter/documentInputRouter находят нужный обработчик.
module.exports = {
  randomCat,
  anycrap,
  excuser,
  uselessFact,
  steamSales,
  epicGames,
  guessNumber,
  ticTacToe,
  hangman,
  trivia,
  cities,
  blackjack,
  slotMachine,
  truthOrDare,
};
