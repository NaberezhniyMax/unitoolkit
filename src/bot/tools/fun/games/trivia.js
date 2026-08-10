const { Markup } = require('telegraf');
const { escapeMarkdown } = require('../../network/common/textSafety');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');
const { fetchJson, FunApiError } = require('../common/funApiClient');

const TOOL_NAME = 'trivia';
const TITLE = '🧠 *Викторина*';
const TOTAL_QUESTIONS = 10;
const API_URL = 'https://opentdb.com/api.php?amount=1&type=multiple&encode=url3986';
const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

function shuffle(arr) {
  const result = [...arr];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

async function fetchQuestion() {
  const data = await fetchJson(API_URL);

  if (data.response_code !== 0 || !data.results?.length) {
    throw new FunApiError('Не удалось получить вопрос от Open Trivia DB.');
  }

  const raw = data.results[0];
  const decode = (s) => decodeURIComponent(s);
  const question = decode(raw.question);
  const category = decode(raw.category);
  const correct = decode(raw.correct_answer);
  const incorrect = raw.incorrect_answers.map(decode);
  const options = shuffle([correct, ...incorrect]);

  return { question, category, correct, options };
}

function renderQuestion({ current, total, score, category, question, options }) {
  const optionsBlock = options
    .map((opt, i) => `${OPTION_LETTERS[i]}) ${escapeMarkdown(opt)}`)
    .join('\n');

  return `${TITLE}\n\nВопрос ${current}/${total} · Счёт: ${score}\n_${escapeMarkdown(category)}_\n\n${escapeMarkdown(question)}\n\n${optionsBlock}`;
}

function optionsKeyboard() {
  return Markup.inlineKeyboard([
    OPTION_LETTERS.map((letter, i) => Markup.button.callback(letter, `fun:trivia:answer:${i}`)),
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function revealedKeyboard(isLast) {
  const nextButton = isLast
    ? Markup.button.callback('🏁 Результат', 'fun:trivia:finish')
    : Markup.button.callback('▶️ Далее', 'fun:trivia:next');
  return Markup.inlineKeyboard([[nextButton], [Markup.button.callback('⬅ Назад', 'fun:home')]]);
}

async function askNext(ctx, { score, current, total }) {
  const nextIndex = current + 1;

  try {
    const { question, category, correct, options } = await fetchQuestion();
    const correctIndex = options.indexOf(correct);

    setAwaitingInput(ctx, TOOL_NAME, 'answering', {
      score, current: nextIndex, total, options, correctIndex,
    });

    const text = renderQuestion({ current: nextIndex, total, score, category, question, options });
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...optionsKeyboard() });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось загрузить вопрос.';
    clearAwaitingInput(ctx);
    await ctx.editMessageText(`${TITLE}\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([[Markup.button.callback('⬅ Назад', 'fun:home')]]),
    });
  }
}

async function startFlow(ctx) {
  await ctx.editMessageText(`${TITLE}\n\n⏳ Загружаю первый вопрос...`, { parse_mode: 'Markdown' });
  await askNext(ctx, { score: 0, current: 0, total: TOTAL_QUESTIONS });
}

function registerActions(bot) {
  bot.action('fun:tool:trivia', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });

  bot.action(/^fun:trivia:answer:(\d)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting || awaiting.tool !== TOOL_NAME) return;

    const { score, current, total, options, correctIndex } = awaiting.params;
    const picked = Number(ctx.match[1]);
    const isCorrect = picked === correctIndex;
    const newScore = score + (isCorrect ? 1 : 0);

    const revealBlock = options
      .map((opt, i) => {
        const mark = i === correctIndex ? ' ✅' : i === picked ? ' ❌' : '';
        return `${OPTION_LETTERS[i]}) ${escapeMarkdown(opt)}${mark}`;
      })
      .join('\n');

    const resultLine = isCorrect ? '🎉 Верно!' : '😕 Неверно.';
    const text = `${TITLE}\n\nВопрос ${current}/${total} · Счёт: ${newScore}\n\n${resultLine}\n\n${revealBlock}`;

    setAwaitingInput(ctx, TOOL_NAME, 'revealed', { score: newScore, current, total });
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...revealedKeyboard(current >= total) });
  });

  bot.action('fun:trivia:next', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting || awaiting.tool !== TOOL_NAME) return;
    await askNext(ctx, awaiting.params);
  });

  bot.action('fun:trivia:finish', async (ctx) => {
    await ctx.answerCbQuery();
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting || awaiting.tool !== TOOL_NAME) return;

    const { score, total } = awaiting.params;
    clearAwaitingInput(ctx);

    await ctx.editMessageText(`${TITLE}\n\n🏁 Результат: ${score}/${total}`, {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([
        [Markup.button.callback('🔁 Играть снова', 'fun:tool:trivia')],
        [Markup.button.callback('⬅ Назад', 'fun:home')],
      ]),
    });
  });
}

module.exports = { TOOL_NAME, registerActions };
