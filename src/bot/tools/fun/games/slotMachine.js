const { Markup } = require('telegraf');
const { backOnly } = require('../../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');
const { STARTING_BALANCE, getBalance, getAccrualStatus, setBalance, addBalance } = require('../../../../utils/economyStore');

const TOOL_NAME = 'slotMachine';
const TITLE = '🎰 *Слот-машина*';
const MIN_BET = 10;
const BET_PRESETS = [10, 50, 100, 500];
const SPIN_FRAME_DELAY_MS = 250;
const SPIN_FRAMES = 10; // прокруток перед итогом

// Чем реже символ, тем выше выплата
const SYMBOLS = [
  { icon: '🍒', weight: 20, payout: 2 },
  { icon: '🍋', weight: 20, payout: 3 },
  { icon: '🍊', weight: 20, payout: 4 },
  { icon: '🍇', weight: 15, payout: 5 },
  { icon: '🔔', weight: 10, payout: 10 },
  { icon: '💎', weight: 6, payout: 20 },
  { icon: '7️⃣', weight: 5, payout: 50 },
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

function sleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function formatNumber(value) {
  return value.toLocaleString('ru-RU');
}

/** Оставшееся время до следующего пассивного начисления в формате "Xч Yм". */
function formatDuration(ms) {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes} мин`;
  if (minutes === 0) return `${hours} ч`;
  return `${hours} ч ${minutes} мин`;
}

/** Барабаны в виде рамки моноширинным блоком — визуально похоже на настоящий автомат. */
function renderReels(reels) {
  const [a, b, c] = reels.map((s) => s.icon);
  return [
    '```',
    '┌─────┬─────┬─────────┐',
    `│ ${a}  │ ${b}  │ ${c}  │`,
    '└─────┴─────┴─────────┘',
    '```',
  ].join('\n');
}

function renderAccrualLine(status) {
  return `⏰ Следующее начисление +${formatNumber(status.amount)}: через ${formatDuration(status.msUntilNext)}`;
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
    [Markup.button.callback('🏆 Таблица выплат', 'fun:slot:paytable')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function betKeyboard(balance) {
  const rows = BET_PRESETS
    .filter((amount) => amount <= balance)
    .map((amount) => [Markup.button.callback(`💵 Ставка ${amount}`, `fun:slot:spin:${amount}`)]);
  rows.push([Markup.button.callback('✏️ Своя ставка', 'fun:slot:bet:custom')]);
  rows.push([Markup.button.callback('🏆 Таблица выплат', 'fun:slot:paytable')]);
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
  const status = getAccrualStatus(ctx.from.id);
  const send = viaReply ? ctx.reply.bind(ctx) : ctx.editMessageText.bind(ctx);

  if (status.balance < MIN_BET) {
    await send(
      `${TITLE}\n\n💰 Баланс: *${formatNumber(status.balance)}*\n${renderAccrualLine(status)}\n\nСтавок не осталось 😔`,
      { parse_mode: 'Markdown', ...claimKeyboard() },
    );
    return;
  }

  await send(
    `${TITLE}\n\n💰 Баланс: *${formatNumber(status.balance)}*\n${renderAccrualLine(status)}\n\nВыберите ставку:`,
    { parse_mode: 'Markdown', ...betKeyboard(status.balance) },
  );
}
  const lines_render = SYMBOLS
    .slice()
    .reverse()
    .map((s) => `${s.icon}${s.icon}${s.icon}  -  ×${s.payout}`);

async function showPaytable(ctx) {
  const lines = SYMBOLS
    .slice()
    .reverse()
    .map((s) => `${s.icon}${s.icon}${s.icon}  -  ×${s.payout} от ставки`);

  const text = [
    TITLE,
    '',
    '🏆 *Таблица выплат* (три одинаковых символа):',
    '',
    ...lines,
    '',
    '🤝 Два любых одинаковых символа - ставка возвращается.',
    '💸 Ни одного совпадения - ставка сгорает.',
  ].join('\n');

  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...backOnly('fun:tool:slotMachine') });
}

async function doSpin(ctx, bet, { viaReply }) {
  const userId = ctx.from.id;
  addBalance(userId, -bet);

  const finalReels = spinReels();
  const outcome = computeOutcome(finalReels, bet);
  if (outcome.credit) addBalance(userId, outcome.credit);

  const balance = getBalance(userId);
  clearAwaitingInput(ctx);


  const spinningText = (reels) => `${TITLE}\n\n${lines_render.join('\n')}\n\n${renderReels(reels)}\n\n🎲 Крутим барабаны...`;
  const spinExtra = { parse_mode: 'Markdown' };

  // Небольшая анимация "прокрутки" — пара кадров со случайными символами перед
  // финальным результатом, чтобы автомат ощущался как настоящий, а не как мгновенный
  // расчёт формулы.
  let message = viaReply ? await ctx.reply(spinningText(spinReels()), spinExtra) : null;
  if (!viaReply) await ctx.editMessageText(spinningText(spinReels()), spinExtra).catch(() => {});

  const editFrame = async (text, extra) => {
    if (viaReply) {
      await ctx.telegram.editMessageText(ctx.chat.id, message.message_id, undefined, text, extra).catch(() => {});
    } else {
      await ctx.editMessageText(text, extra).catch(() => {});
    }
  };

  for (let i = 0; i < SPIN_FRAMES; i += 1) {
    await sleep(SPIN_FRAME_DELAY_MS);
    await editFrame(spinningText(spinReels()), spinExtra);
  }
  await sleep(SPIN_FRAME_DELAY_MS);

  let resultLine;
  if (outcome.kind === 'jackpot' && outcome.symbol.icon === '7️⃣') {
    resultLine = `🎰💰 *ДЖЕКПОТ!!!* 💰🎰\nТри семёрки! Выигрыш: *+${formatNumber(outcome.credit)}* (×${outcome.symbol.payout})`;
  } else if (outcome.kind === 'jackpot') {
    resultLine = `🎉 Три одинаковых! Выигрыш: *+${formatNumber(outcome.credit)}* (×${outcome.symbol.payout})`;
  } else if (outcome.kind === 'push') {
    resultLine = '🤝 Два совпали! Ставка возвращена.';
  } else {
    resultLine = `💸 Не повезло. Потеряно: *-${formatNumber(bet)}*.`;
  }
 // Финальный результат — барабаны, выигрыш/проигрыш и текущий баланс.
  const text = `${TITLE}\n\n${lines_render.join('\n')}\n\n${renderReels(finalReels)}\n\n${resultLine}\n\n💰 Баланс: *${formatNumber(balance)}*`;
  const extra = { parse_mode: 'Markdown', ...resultKeyboard(bet, balance) };

  if (viaReply) {
    await ctx.telegram.editMessageText(ctx.chat.id, message.message_id, undefined, text, extra)
      .catch(async () => { await ctx.reply(text, extra); });
  } else {
    await ctx.editMessageText(text, extra);
  }
}

async function askForCustomBet(ctx) {
  const balance = getBalance(ctx.from.id);
  setAwaitingInput(ctx, TOOL_NAME, 'awaitBet', {});
  await ctx.editMessageText(
    `${TITLE}\n\n✏️ Отправьте сумму ставки (число от ${MIN_BET} до ${formatNumber(balance)}):`,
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
      `⚠️ Введите целое число от ${MIN_BET} до ${formatNumber(balance)}.`,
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

  bot.action('fun:slot:paytable', async (ctx) => {
    await ctx.answerCbQuery();
    await showPaytable(ctx);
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
