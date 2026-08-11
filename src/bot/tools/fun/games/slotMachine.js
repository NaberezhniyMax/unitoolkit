const { Markup } = require('telegraf');
const { backOnly } = require('../../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');
const { STARTING_BALANCE, getBalance, setBalance, addBalance } = require('../../../../utils/economyStore');

const TOOL_NAME = 'slotMachine';
const TITLE = '🎰 *Слот-машина*';
const MIN_BET = 10;
const BET_PRESETS = [10, 50, 100, 500];

// Чем реже символ, тем выше выплата за три одинаковых в ряд (классическая логика слотов).
const SYMBOLS = [
  { icon: '🍒', weight: 30, payout: 2 },
  { icon: '🍋', weight: 25, payout: 3 },
  { icon: '🍊', weight: 20, payout: 4 },
  { icon: '🍇', weight: 15, payout: 5 },
  { icon: '🔔', weight: 6, payout: 10 },
  { icon: '💎', weight: 3, payout: 20 },
  { icon: '7️⃣', weight: 1, payout: 50 },
];
const TOTAL_WEIGHT = SYMBOLS.reduce((sum, s) => sum + s.weight, 0);

function weightedPick() {
  let roll = Math.random() * TOTAL_WEIGHT;
  for (const symbol of SYMBOLS) {
    if (roll < symbol.weight) return symbol;
    roll -= symbol.weight;
  }
  return SYMBOLS[SYMBOLS.length - 1];
}

function spinReels() {
  return [weightedPick(), weightedPick(), weightedPick()];
}

function renderReels(reels) {
  return reels.map((s) => s.icon).join('  |  ');
}

/**
 * Правила выплат: три одинаковых символа — bet × множитель символа; два любых
 * одинаковых — ставка просто возвращается (push); иначе ставка сгорает целиком.
 * Ставка уже списана с баланса ДО вызова этой функции — здесь считается, сколько
 * начислить обратно.
 */
function computeOutcome(reels, bet) {
  const [a, b, c] = reels;

  if (a.icon === b.icon && b.icon === c.icon) {
    return { kind: 'jackpot', credit: bet * a.payout, symbol: a };
  }
  if (a.icon === b.icon || b.icon === c.icon || a.icon === c.icon) {
    return { kind: 'push', credit: bet };
  }
  return { kind: 'lose', credit: 0 };
}

function claimKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🎁 Получить стартовый баланс', 'fun:slot:claim')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function betKeyboard(balance) {
  const rows = BET_PRESETS
    .filter((amount) => amount <= balance)
    .map((amount) => [Markup.button.callback(`💵 Ставка ${amount}`, `fun:slot:spin:${amount}`)]);
  rows.push([Markup.button.callback('✏️ Своя ставка', 'fun:slot:bet:custom')]);
  rows.push([Markup.button.callback('⬅ Назад', 'fun:home')]);
  return Markup.inlineKeyboard(rows);
}

function resultKeyboard(bet, balance) {
  const rows = [];
  if (balance >= bet) {
    rows.push([Markup.button.callback(`🔁 Ещё раз (${bet})`, `fun:slot:spin:${bet}`)]);
  }
  rows.push([Markup.button.callback('💰 Изменить ставку', 'fun:tool:slotMachine')]);
  rows.push([Markup.button.callback('⬅ Назад', 'fun:home')]);
  return Markup.inlineKeyboard(rows);
}

async function showBetSelect(ctx, { viaReply } = {}) {
  clearAwaitingInput(ctx);
  const balance = getBalance(ctx.from.id);
  const send = viaReply ? ctx.reply.bind(ctx) : ctx.editMessageText.bind(ctx);

  if (balance < MIN_BET) {
    await send(`${TITLE}\n\n💰 Баланс: *${balance}*\n\nСтавок не осталось 😔`, {
      parse_mode: 'Markdown',
      ...claimKeyboard(),
    });
    return;
  }

  await send(`${TITLE}\n\n💰 Баланс: *${balance}*\n\nВыберите ставку:`, {
    parse_mode: 'Markdown',
    ...betKeyboard(balance),
  });
}

async function doSpin(ctx, bet, { viaReply }) {
  const userId = ctx.from.id;
  addBalance(userId, -bet);

  const reels = spinReels();
  const outcome = computeOutcome(reels, bet);
  if (outcome.credit) addBalance(userId, outcome.credit);

  const balance = getBalance(userId);
  let resultLine;

  if (outcome.kind === 'jackpot') {
    resultLine = `🎉 Три одинаковых! Выигрыш: *+${outcome.credit}* (×${outcome.symbol.payout})`;
  } else if (outcome.kind === 'push') {
    resultLine = `🤝 Два совпали — ставка возвращена.`;
  } else {
    resultLine = `💸 Не повезло. Потеряно: *-${bet}*.`;
  }

  const text = `${TITLE}\n\n${renderReels(reels)}\n\n${resultLine}\n\n💰 Баланс: *${balance}*`;
  const extra = { parse_mode: 'Markdown', ...resultKeyboard(bet, balance) };

  clearAwaitingInput(ctx);
  if (viaReply) {
    await ctx.reply(text, extra);
  } else {
    await ctx.editMessageText(text, extra);
  }
}

async function askForCustomBet(ctx) {
  const balance = getBalance(ctx.from.id);
  setAwaitingInput(ctx, TOOL_NAME, 'awaitBet', {});
  await ctx.editMessageText(
    `${TITLE}\n\n✏️ Отправьте сумму ставки (целое число от ${MIN_BET} до ${balance}):`,
    { parse_mode: 'Markdown', ...backOnly('fun:tool:slotMachine') },
  );
}

async function handleTextInput(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  if (!awaiting || awaiting.tool !== TOOL_NAME || awaiting.step !== 'awaitBet') return;

  const balance = getBalance(ctx.from.id);
  const bet = Number.parseInt(String(text).trim(), 10);

  if (!Number.isFinite(bet) || bet < MIN_BET || bet > balance) {
    await ctx.reply(
      `⚠️ Введите целое число от ${MIN_BET} до ${balance}.`,
      backOnly('fun:tool:slotMachine'),
    );
    return; // остаёмся на том же шаге, чтобы пользователь мог повторить ввод
  }

  await doSpin(ctx, bet, { viaReply: true });
}

function registerActions(bot) {
  bot.action('fun:tool:slotMachine', async (ctx) => {
    await ctx.answerCbQuery();
    await showBetSelect(ctx);
  });

  bot.action('fun:slot:claim', async (ctx) => {
    await ctx.answerCbQuery('Баланс пополнен');
    setBalance(ctx.from.id, STARTING_BALANCE);
    await showBetSelect(ctx);
  });

  bot.action('fun:slot:bet:custom', async (ctx) => {
    await ctx.answerCbQuery();
    await askForCustomBet(ctx);
  });

  bot.action(/^fun:slot:spin:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const bet = Number(ctx.match[1]);
    const balance = getBalance(ctx.from.id);

    if (bet < MIN_BET || bet > balance) {
      await showBetSelect(ctx);
      return;
    }

    await doSpin(ctx, bet, { viaReply: false });
  });
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
