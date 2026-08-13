const { Markup } = require('telegraf');
const { backOnly } = require('../../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');
const { STARTING_BALANCE, getBalance, getAccrualStatus, setBalance, addBalance } = require('../../../../utils/economyStore');

const TOOL_NAME = 'blackjack';
const TITLE = '🃏 *Блэкджек*';
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];
const DEALER_STANDS_AT = 17;
const HIDDEN_CARD = '🂠';
const MIN_BET = 10;
const BET_PRESETS = [10, 50, 100, 500];
// Натуральный блэкджек платит 3:2 (полторы ставки сверху), обычная победа - 1:1.
const BLACKJACK_PAYOUT_MULTIPLIER = 1.5;

function buildShuffledDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) deck.push({ rank, suit });
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function cardLabel(card) {
  return `${card.rank}${card.suit}`;
}

function handLabel(hand) {
  return hand.map(cardLabel).join(' ');
}

function computeScore(hand) {
  let total = 0;
  let aces = 0;
  for (const card of hand) {
    if (card.rank === 'A') {
      total += 11;
      aces += 1;
    } else if (card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') {
      total += 10;
    } else {
      total += Number(card.rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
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

function renderAccrualLine(status) {
  return `⏰ Следующее начисление +${formatNumber(status.amount)}: через ${formatDuration(status.msUntilNext)}`;
}

function claimKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🎁 Получить стартовый баланс', 'fun:blackjack:claim')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

/** Стол со ставками - те же пресеты, что и в слот-машине, для единого UX казино-раздела. */
function betKeyboard(balance) {
  const rows = BET_PRESETS
    .filter((amount) => amount <= balance)
    .map((amount) => [Markup.button.callback(`💵 Ставка ${amount}`, `fun:blackjack:deal:${amount}`)]);
  rows.push([Markup.button.callback('✏️ Своя ставка', 'fun:blackjack:bet:custom')]);
  rows.push([Markup.button.callback('⬅ Назад', 'fun:home')]);
  return Markup.inlineKeyboard(rows);
}

function playingKeyboard(state) {
  const row1 = [Markup.button.callback('🃏 Взять карту', 'fun:blackjack:hit'), Markup.button.callback('✋ Хватит', 'fun:blackjack:stand')];
  const rows = [row1];

  const canDouble = state.playerHand.length === 2 && !state.doubled && getBalance(state.userId) >= state.bet;
  if (canDouble) {
    rows.push([Markup.button.callback(`⏫ Удвоить (до ${state.bet * 2})`, 'fun:blackjack:double')]);
  }

  rows.push([Markup.button.callback('⬅ Назад', 'fun:home')]);
  return Markup.inlineKeyboard(rows);
}

function resultKeyboard(bet, balance) {
  const rows = [];
  if (balance >= bet) {
    rows.push([Markup.button.callback(`🔁 Ещё раз (${formatNumber(bet)})`, `fun:blackjack:deal:${bet}`)]);
  }
  rows.push([Markup.button.callback('💰 Изменить ставку', 'fun:tool:blackjack')]);
  rows.push([Markup.button.callback('⬅ Назад', 'fun:home')]);
  return Markup.inlineKeyboard(rows);
}

function renderPlaying({ playerHand, dealerHand, bet, doubled }) {
  const playerScore = computeScore(playerHand);
  const betLine = doubled ? `💵 Ставка: *${formatNumber(bet)}* (удвоена)` : `💵 Ставка: *${formatNumber(bet)}*`;
  return [ `${TITLE}
             ┌──────────────────────────────────┐                      
                         🤵 Дилер:
              
                         ${cardLabel(dealerHand[0])} ${HIDDEN_CARD}

                         ${handLabel(playerHand)} (${playerScore})
                         
                     🧑 Ты: ${betLine}
                                       
                     
             └──────────────────────────────────┘`
  ]
}

function renderResult({ playerHand, dealerHand, bet }, resultText, balance) {
  const playerScore = computeScore(playerHand);
  const dealerScore = computeScore(dealerHand);
  return [ `${TITLE}
             ┌──────────────────────────────────┐              
                          🤵 Дилер:                    

                          ${handLabel(dealerHand)} (${dealerScore})
             

                         ${handLabel(playerHand)} (${playerScore})   

                     🧑 Ты: 💵 Ставка: *${formatNumber(bet)}*
               💰 Баланс: *${formatNumber(balance)}*    ${resultText}
                                                         
             └──────────────────────────────────┘`
          ];
       
       
        }         

/** Дилер добирает карты по стандартному правилу: берёт, пока сумма меньше 17. */
function playDealer(deck, dealerHand) {
  while (computeScore(dealerHand) < DEALER_STANDS_AT) {
    dealerHand.push(deck.pop());
  }
}

/**
 * Возвращает { text, credit } - credit - сколько зачислить на баланс сверх уже
 * списанной ставки (0, если ставка сгорает целиком).
 */
function resolveOutcome(playerScore, dealerScore, bet) {
  if (playerScore > 21) return { text: '💀 Перебор! Дилер выиграл.', credit: 0 };
  if (dealerScore > 21) return { text: '🎉 У дилера перебор - ты выиграл!', credit: bet * 2 };
  if (playerScore > dealerScore) return { text: '🎉 Ты выиграл!', credit: bet * 2 };
  if (playerScore < dealerScore) return { text: '💻 Дилер выиграл.', credit: 0 };
  return { text: '🤝 Ничья (push). Ставка возвращена.', credit: bet };
}

async function finishGame(ctx, state, { revealAndDrawDealer }) {
  const { deck, playerHand, dealerHand, bet, userId } = state;

  if (revealAndDrawDealer) {
    playDealer(deck, dealerHand);
  }

  const playerScore = computeScore(playerHand);
  const dealerScore = computeScore(dealerHand);
  const outcome = resolveOutcome(playerScore, dealerScore, bet);
  if (outcome.credit) addBalance(userId, outcome.credit);
  const balance = getBalance(userId);

  clearAwaitingInput(ctx);
  await ctx.editMessageText(renderResult(state, outcome.text, balance), {
    parse_mode: 'Markdown',
    ...resultKeyboard(bet, balance),
  });
}

async function showBetSelect(ctx, { viaReply } = {}) {
  clearAwaitingInput(ctx);
  const status = getAccrualStatus(ctx.from.id);
  const send = viaReply ? ctx.reply.bind(ctx) : ctx.editMessageText.bind(ctx);

  if (status.balance < MIN_BET) {
    await send(
      `${TITLE}\n\n💰 Баланс: *${formatNumber(status.balance)}*\n${renderAccrualLine(status)}\n\nСтавок не осталось 😔`,
      { parse_mode: 'Markdown', ...claimKeyboard() },
    ).catch(async () => { await ctx.reply(`${TITLE}\n\nСтавок не осталось 😔`, { parse_mode: 'Markdown', ...claimKeyboard() }); });
    return;
  }

  await send(
    `${TITLE}\n\n💰 Баланс: *${formatNumber(status.balance)}*\n${renderAccrualLine(status)}\n\nВыберите ставку за столом:`,
    { parse_mode: 'Markdown', ...betKeyboard(status.balance) },
  ).catch(async () => {
    await ctx.reply(
      `${TITLE}\n\n💰 Баланс: *${formatNumber(status.balance)}*\n${renderAccrualLine(status)}\n\nВыберите ставку за столом:`,
      { parse_mode: 'Markdown', ...betKeyboard(status.balance) },
    );
  });
}

async function startGame(ctx, bet, { viaReply }) {
  const userId = ctx.from.id;
  const balance = getBalance(userId);

  if (bet < MIN_BET || bet > balance) {
    await showBetSelect(ctx, { viaReply });
    return;
  }

  addBalance(userId, -bet);

  const deck = buildShuffledDeck();
  const playerHand = [deck.pop(), deck.pop()];
  const dealerHand = [deck.pop(), deck.pop()];
  const state = { deck, playerHand, dealerHand, bet, doubled: false, userId };

  const send = viaReply ? ctx.reply.bind(ctx) : ctx.editMessageText.bind(ctx);

  // Натуральный блэкджек (21 на первых двух картах) - раунд завершается сразу, выплата 3:2.
  if (computeScore(playerHand) === 21) {
    const dealerScore = computeScore(dealerHand);
    let resultText;
    let credit;
    if (dealerScore === 21) {
      resultText = '🤝 У обоих блэкджек - ничья. Ставка возвращена.';
      credit = bet;
    } else {
      resultText = `🎉 Блэкджек! Выплата 3:2 (+${formatNumber(Math.round(bet * BLACKJACK_PAYOUT_MULTIPLIER))}).`;
      credit = bet + Math.round(bet * BLACKJACK_PAYOUT_MULTIPLIER);
    }
    addBalance(userId, credit);
    const balanceAfter = getBalance(userId);
    clearAwaitingInput(ctx);
    await send(renderResult(state, resultText, balanceAfter), {
      parse_mode: 'Markdown',
      ...resultKeyboard(bet, balanceAfter),
    });
    return;
  }

  setAwaitingInput(ctx, TOOL_NAME, 'playing', state);
  await send(renderPlaying(state), { parse_mode: 'Markdown', ...playingKeyboard(state) });
}

async function askForCustomBet(ctx) {
  const balance = getBalance(ctx.from.id);
  setAwaitingInput(ctx, TOOL_NAME, 'awaitBet', {});
  await ctx.editMessageText(
    `${TITLE}\n\n✏️ Отправьте сумму ставки (число от ${MIN_BET} до ${formatNumber(balance)}):`,
    { parse_mode: 'Markdown', ...backOnly('fun:tool:blackjack') },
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
      backOnly('fun:tool:blackjack'),
    );
    return; // остаёмся на том же шаге, чтобы пользователь мог повторить ввод
  }

  await startGame(ctx, bet, { viaReply: true });
}

function registerActions(bot) {
  bot.action('fun:tool:blackjack', async (ctx) => {
    await ctx.answerCbQuery();
    await showBetSelect(ctx);
  });

  bot.action('fun:blackjack:claim', async (ctx) => {
    await ctx.answerCbQuery('Баланс пополнен');
    setBalance(ctx.from.id, STARTING_BALANCE);
    await showBetSelect(ctx);
  });

  bot.action('fun:blackjack:bet:custom', async (ctx) => {
    await ctx.answerCbQuery();
    await askForCustomBet(ctx);
  });

  bot.action(/^fun:blackjack:deal:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const bet = Number(ctx.match[1]);
    await startGame(ctx, bet, { viaReply: false });
  });

  bot.action('fun:blackjack:hit', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting || awaiting.tool !== TOOL_NAME) return;

    const state = awaiting.params;
    state.playerHand.push(state.deck.pop());

    if (computeScore(state.playerHand) > 21) {
      await finishGame(ctx, state, { revealAndDrawDealer: false });
      return;
    }

    setAwaitingInput(ctx, TOOL_NAME, 'playing', state);
    await ctx.editMessageText(renderPlaying(state), { parse_mode: 'Markdown', ...playingKeyboard(state) });
  });

  bot.action('fun:blackjack:stand', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting || awaiting.tool !== TOOL_NAME) return;

    await finishGame(ctx, awaiting.params, { revealAndDrawDealer: true });
  });

  // Удвоение: списывается ещё одна ставка, игрок берёт ровно одну карту и раунд
  // завершается автоматически (стандартное правило Double Down в блэкджеке).
  bot.action('fun:blackjack:double', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting || awaiting.tool !== TOOL_NAME) return;

    const state = awaiting.params;
    const eligible = state.playerHand.length === 2 && !state.doubled && getBalance(state.userId) >= state.bet;
    if (!eligible) {
      await ctx.editMessageText(renderPlaying(state), { parse_mode: 'Markdown', ...playingKeyboard(state) });
      return;
    }

    addBalance(state.userId, -state.bet);
    state.bet *= 2;
    state.doubled = true;
    state.playerHand.push(state.deck.pop());

    if (computeScore(state.playerHand) > 21) {
      await finishGame(ctx, state, { revealAndDrawDealer: false });
      return;
    }

    await finishGame(ctx, state, { revealAndDrawDealer: true });
  });
}

module.exports = { TOOL_NAME, registerActions, handleTextInput, computeScore, buildShuffledDeck };
