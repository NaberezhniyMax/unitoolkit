const { Markup } = require('telegraf');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');

const TOOL_NAME = 'ticTacToe';
const TITLE = '❌⭕ *Крестики-нолики*';

const WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

function checkWinner(board) {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[b] === board[c]) return board[a];
  }
  if (board.every((cell) => cell)) return 'draw';
  return null;
}

function findWinningMove(board, symbol) {
  for (let i = 0; i < 9; i += 1) {
    if (board[i]) continue;
    const next = [...board];
    next[i] = symbol;
    if (checkWinner(next) === symbol) return i;
  }
  return null;
}

/** Простой ИИ: выиграть, если можно; иначе заблокировать игрока; иначе центр/угол/случайно. */
function pickBotMove(board, botSymbol, playerSymbol) {
  const winMove = findWinningMove(board, botSymbol);
  if (winMove !== null) return winMove;

  const blockMove = findWinningMove(board, playerSymbol);
  if (blockMove !== null) return blockMove;

  if (!board[4]) return 4;

  const corners = [0, 2, 6, 8].filter((i) => !board[i]);
  if (corners.length) return corners[Math.floor(Math.random() * corners.length)];

  const empty = board.map((cell, i) => (cell ? null : i)).filter((i) => i !== null);
  return empty[Math.floor(Math.random() * empty.length)];
}

function cellLabel(cell) {
  if (cell === 'X') return '❌';
  if (cell === 'O') return '⭕';
  return '➖';
}

function symbolIcon(symbol) {
  return symbol === 'X' ? '❌' : '⭕';
}

function boardRows(board, disabled) {
  const rows = [];
  for (let r = 0; r < 3; r += 1) {
    const row = [];
    for (let c = 0; c < 3; c += 1) {
      const i = r * 3 + c;
      row.push(Markup.button.callback(cellLabel(board[i]), disabled ? 'fun:ttt:noop' : `fun:ttt:move:${i}`));
    }
    rows.push(row);
  }
  return rows;
}

function playingKeyboard(board) {
  return Markup.inlineKeyboard([...boardRows(board, false), [Markup.button.callback('⬅ Назад', 'fun:home')]]);
}

function finishedKeyboard(board) {
  return Markup.inlineKeyboard([
    ...boardRows(board, true),
    [Markup.button.callback('🔁 Играть снова', 'fun:tool:ticTacToe')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function sideSelectKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('❌ Играть первым (X)', 'fun:ttt:side:X')],
    [Markup.button.callback('⭕ Играть вторым (O)', 'fun:ttt:side:O')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

async function showSideSelect(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE}\n\nЗа кого хочешь играть?`, {
    parse_mode: 'Markdown',
    ...sideSelectKeyboard(),
  });
}

function turnMessage(board, playerSymbol) {
  return `${TITLE}\n\nТы играешь за ${symbolIcon(playerSymbol)}. Твой ход!`;
}

async function startGame(ctx, playerSymbol) {
  const botSymbol = playerSymbol === 'X' ? 'O' : 'X';
  let board = Array(9).fill(null);

  // Если пользователь выбрал играть вторым, бот (X) делает первый ход сразу.
  if (botSymbol === 'X') {
    const firstMove = pickBotMove(board, botSymbol, playerSymbol);
    board = [...board];
    board[firstMove] = botSymbol;
  }

  setAwaitingInput(ctx, TOOL_NAME, 'playing', { board, playerSymbol, botSymbol });
  await ctx.editMessageText(turnMessage(board, playerSymbol), {
    parse_mode: 'Markdown',
    ...playingKeyboard(board),
  });
}

function registerActions(bot) {
  bot.action('fun:tool:ticTacToe', async (ctx) => {
    await ctx.answerCbQuery();
    await showSideSelect(ctx);
  });

  bot.action(/^fun:ttt:side:(X|O)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await startGame(ctx, ctx.match[1]);
  });

  bot.action('fun:ttt:noop', async (ctx) => {
    await ctx.answerCbQuery();
  });

  bot.action(/^fun:ttt:move:(\d)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting || awaiting.tool !== TOOL_NAME) return;

    const index = Number(ctx.match[1]);
    const { playerSymbol, botSymbol } = awaiting.params;
    const board = [...awaiting.params.board];

    if (board[index]) return; // клетка уже занята — игнорируем повторный тап

    board[index] = playerSymbol;
    let winner = checkWinner(board);

    if (!winner) {
      const botMove = pickBotMove(board, botSymbol, playerSymbol);
      if (botMove !== null && botMove !== undefined) board[botMove] = botSymbol;
      winner = checkWinner(board);
    }

    if (winner) {
      clearAwaitingInput(ctx);
      const resultText = winner === 'draw'
        ? '🤝 Ничья!'
        : winner === playerSymbol ? '🎉 Ты победил!' : '💻 Бот победил!';
      await ctx.editMessageText(`${TITLE}\n\n${resultText}`, {
        parse_mode: 'Markdown',
        ...finishedKeyboard(board),
      });
      return;
    }

    setAwaitingInput(ctx, TOOL_NAME, 'playing', { board, playerSymbol, botSymbol });
    await ctx.editMessageText(turnMessage(board, playerSymbol), {
      parse_mode: 'Markdown',
      ...playingKeyboard(board),
    });
  });
}

module.exports = { TOOL_NAME, registerActions };
