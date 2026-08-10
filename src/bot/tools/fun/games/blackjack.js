const { Markup } = require('telegraf');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');

const TOOL_NAME = 'blackjack';
const TITLE = '🃏 *Блэкджек*';
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];
const DEALER_STANDS_AT = 17;
const HIDDEN_CARD = '🂠';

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

function playingKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🃏 Взять карту', 'fun:blackjack:hit'), Markup.button.callback('✋ Хватит', 'fun:blackjack:stand')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function finishedKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔁 Играть снова', 'fun:tool:blackjack')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function renderPlaying({ playerHand, dealerHand }) {
  const playerScore = computeScore(playerHand);
  return `${TITLE}\n\n🤵 Дилер: ${cardLabel(dealerHand[0])} ${HIDDEN_CARD}\n\n🧑 Ты: ${handLabel(playerHand)} (${playerScore})`;
}

function renderResult({ playerHand, dealerHand }, resultText) {
  const playerScore = computeScore(playerHand);
  const dealerScore = computeScore(dealerHand);
  return `${TITLE}\n\n🤵 Дилер: ${handLabel(dealerHand)} (${dealerScore})\n\n🧑 Ты: ${handLabel(playerHand)} (${playerScore})\n\n${resultText}`;
}

/** Дилер добирает карты по стандартному правилу: берёт, пока сумма меньше 17. */
function playDealer(deck, dealerHand) {
  while (computeScore(dealerHand) < DEALER_STANDS_AT) {
    dealerHand.push(deck.pop());
  }
}

function resolveOutcome(playerScore, dealerScore) {
  if (playerScore > 21) return '💀 Перебор! Дилер выиграл.';
  if (dealerScore > 21) return '🎉 У дилера перебор — ты выиграл!';
  if (playerScore > dealerScore) return '🎉 Ты выиграл!';
  if (playerScore < dealerScore) return '💻 Дилер выиграл.';
  return '🤝 Ничья (push).';
}

async function finishGame(ctx, state, { revealAndDrawDealer }) {
  const { deck, playerHand, dealerHand } = state;

  if (revealAndDrawDealer) {
    playDealer(deck, dealerHand);
  }

  const playerScore = computeScore(playerHand);
  const dealerScore = computeScore(dealerHand);
  const resultText = resolveOutcome(playerScore, dealerScore);

  clearAwaitingInput(ctx);
  await ctx.editMessageText(renderResult(state, resultText), {
    parse_mode: 'Markdown',
    ...finishedKeyboard(),
  });
}

async function startGame(ctx) {
  const deck = buildShuffledDeck();
  const playerHand = [deck.pop(), deck.pop()];
  const dealerHand = [deck.pop(), deck.pop()];
  const state = { deck, playerHand, dealerHand };

  // Натуральный блэкджек (21 на первых двух картах) — раунд завершается сразу.
  if (computeScore(playerHand) === 21) {
    const dealerScore = computeScore(dealerHand);
    const resultText = dealerScore === 21 ? '🤝 У обоих блэкджек — ничья.' : '🎉 Блэкджек! Ты выиграл!';
    await ctx.editMessageText(renderResult(state, resultText), {
      parse_mode: 'Markdown',
      ...finishedKeyboard(),
    });
    return;
  }

  setAwaitingInput(ctx, TOOL_NAME, 'playing', state);
  await ctx.editMessageText(renderPlaying(state), { parse_mode: 'Markdown', ...playingKeyboard() });
}

function registerActions(bot) {
  bot.action('fun:tool:blackjack', async (ctx) => {
    await ctx.answerCbQuery();
    await startGame(ctx);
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
    await ctx.editMessageText(renderPlaying(state), { parse_mode: 'Markdown', ...playingKeyboard() });
  });

  bot.action('fun:blackjack:stand', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting || awaiting.tool !== TOOL_NAME) return;

    await finishGame(ctx, awaiting.params, { revealAndDrawDealer: true });
  });
}

module.exports = { TOOL_NAME, registerActions, computeScore, buildShuffledDeck };
