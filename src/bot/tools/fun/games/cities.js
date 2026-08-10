const { Markup } = require('telegraf');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');
const { editGameMessage, deleteUserMessage, gameOverKeyboard } = require('../common/gameMessage');

const TOOL_NAME = 'cities';
const TITLE = '🏙 *Города*';
const MAX_VISIBLE_HISTORY = 24;
const SKIP_ENDING_LETTERS = ['ь', 'ъ', 'ы'];

// Небольшой встроенный словарь городов России и СНГ. Покрывает большинство букв,
// на которые обычно попадает игра. Внешний API не требуется — правила игры простые.
const CITIES = [
  'Москва', 'Астрахань', 'Нижний Новгород', 'Дубна', 'Архангельск', 'Курск',
  'Смоленск', 'Казань', 'Ярославль', 'Воронеж', 'Владивосток', 'Калининград',
  'Дербент', 'Тамбов', 'Волгоград', 'Дмитров', 'Владимир', 'Ростов-на-Дону',
  'Тверь', 'Рязань', 'Новороссийск', 'Краснодар', 'Екатеринбург', 'Гатчина',
  'Иркутск', 'Кострома', 'Анадырь', 'Рыбинск', 'Новосибирск', 'Кемерово',
  'Омск', 'Красноярск', 'Уфа', 'Абакан', 'Норильск', 'Липецк',
  'Курган', 'Нальчик', 'Чебоксары', 'Йошкар-Ола', 'Александров', 'Валдай',
  'Тула', 'Алушта', 'Тюмень', 'Няндома', 'Азов', 'Владикавказ',
  'Дудинка', 'Клин', 'Великий Новгород', 'Дно', 'Одинцово', 'Обнинск',
  'Новочеркасск', 'Каспийск', 'Калуга', 'Ангарск', 'Кировск', 'Кисловодск',
  'Кузнецк', 'Керчь', 'Чита', 'Азнакаево', 'Ейск', 'Кызыл',
  'Люберцы', 'Ярцево', 'Оренбург', 'Гагарин', 'Наро-Фоминск', 'Кинешма',
  'Мурманск', 'Курганинск', 'Магадан', 'Находка', 'Ачинск', 'Кинель',
  'Ливны', 'Луга', 'Гдов', 'Всеволожск', 'Мытищи', 'Ижевск',
  'Джанкой', 'Апатиты', 'Ставрополь', 'Пенза', 'Ясногорск', 'Задонск',
  'Ноябрьск', 'Кириши', 'Ишим', 'Мичуринск', 'Новокузнецк', 'Каргополь',
  'Луховицы', 'Углич', 'Чехов', 'Волжск', 'Кириллов', 'Волоколамск',
  'Пятигорск', 'Гродно', 'Одесса', 'Севастополь', 'Липки', 'Ирбит',
  'Тобольск', 'Аксай', 'Александровск', 'Каменск-Уральский', 'Гурьевск', 'Тольятти',
  'Ялта', 'Анапа', 'Артём', 'Мурино', 'Орёл', 'Лабинск',
  'Копейск', 'Кулебаки', 'Курчатов', 'Тихвин', 'Верхотурье', 'Егорьевск',
  'Ершов', 'Волгодонск', 'Хабаровск', 'Новоуральск', 'Североморск', 'Балашиха',
  'Барнаул', 'Белгород', 'Брянск', 'Бийск', 'Батайск', 'Железногорск',
  'Жуковский', 'Житомир', 'Цимлянск', 'Цнинский', 'Шахты', 'Шуя',
  'Щёлково', 'Щербинка', 'Элиста', 'Энгельс', 'Эжва', 'Юрга',
  'Южно-Сахалинск', 'Юрьев-Польский', 'Феодосия', 'Фрязино', 'Фурманов',
];

function normalizeWord(word) {
  return String(word)
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/й/g, 'и')
    .replace(/\s+/g, ' ');
}

function computeNextLetter(normalizedCity) {
  const lastWord = normalizedCity.split(/[\s-]+/).pop();
  let letter = lastWord.slice(-1);
  if (SKIP_ENDING_LETTERS.includes(letter)) {
    letter = lastWord.slice(-2, -1) || letter;
  }
  return letter;
}

function findBotCity(letter, usedSet) {
  const candidates = CITIES.filter((city) => {
    const normalized = normalizeWord(city);
    return normalized.charAt(0) === letter && !usedSet.has(normalized);
  });
  if (!candidates.length) return null;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function validateUserCity(rawText, requiredLetter, usedSet) {
  const trimmed = String(rawText).trim();

  if (!trimmed || trimmed.length > 40) {
    return { ok: false, reason: 'Название города выглядит некорректно.' };
  }
  if (!/^[а-яёА-ЯЁ\s-]+$/.test(trimmed)) {
    return { ok: false, reason: 'Используйте только русские буквы.' };
  }

  const normalized = normalizeWord(trimmed);

  if (requiredLetter && normalized.charAt(0) !== requiredLetter) {
    return { ok: false, reason: `Город должен начинаться на букву «${requiredLetter.toUpperCase()}».` };
  }

  const known = CITIES.find((city) => normalizeWord(city) === normalized);
  if (!known) {
    return { ok: false, reason: 'Не знаю такого города 🤔 Попробуйте другой.' };
  }

  if (usedSet.has(normalized)) {
    return { ok: false, reason: 'Этот город уже был назван.' };
  }

  return { ok: true, city: known, normalized };
}

function playingKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('💡 Подсказка', 'fun:cities:hint')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function renderState({ history, requiredLetter }) {
  const visible = history.slice(-MAX_VISIBLE_HISTORY);
  const lines = visible.map((m) => `${m.who === 'user' ? 'Ты' : 'Toolkit'}: ${m.city}`);
  const historyBlock = lines.length ? lines.join('\n') : '_Пока ходов нет._';
  const prompt = requiredLetter
    ? `Город на букву «${requiredLetter.toUpperCase()}»:`
    : 'Напиши любой город, чтобы начать игру:';

  return `${TITLE}\n\n${historyBlock}\n\n${prompt}`;
}

async function startGame(ctx) {
  const messageId = ctx.callbackQuery.message.message_id;
  const state = { history: [], used: [], requiredLetter: null, messageId };

  setAwaitingInput(ctx, TOOL_NAME, 'playing', state);
  await ctx.editMessageText(renderState(state), { parse_mode: 'Markdown', ...playingKeyboard() });
}

async function handleTextInput(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  const { history, used, requiredLetter, messageId } = awaiting.params;

  await deleteUserMessage(ctx);

  const usedSet = new Set(used);
  const validation = validateUserCity(text, requiredLetter, usedSet);

  if (!validation.ok) {
    await editGameMessage(ctx, messageId, `${renderState(awaiting.params)}\n\n⚠️ ${validation.reason}`, {
      ...playingKeyboard(),
    });
    return;
  }

  const newHistory = [...history, { who: 'user', city: validation.city }];
  usedSet.add(validation.normalized);

  const botLetter = computeNextLetter(validation.normalized);
  const botCity = findBotCity(botLetter, usedSet);

  if (!botCity) {
    clearAwaitingInput(ctx);
    await editGameMessage(
      ctx,
      messageId,
      `${renderState({ history: newHistory, requiredLetter: null })}\n\n🏳️ Сдаюсь! Не знаю город на букву «${botLetter.toUpperCase()}». Ты выиграл 🎉`,
      gameOverKeyboard('fun:tool:cities'),
    );
    return;
  }

  const botNormalized = normalizeWord(botCity);
  usedSet.add(botNormalized);
  const finalHistory = [...newHistory, { who: 'bot', city: botCity }];
  const nextRequiredLetter = computeNextLetter(botNormalized);

  const newState = { history: finalHistory, used: [...usedSet], requiredLetter: nextRequiredLetter, messageId };
  setAwaitingInput(ctx, TOOL_NAME, 'playing', newState);
  await editGameMessage(ctx, messageId, renderState(newState), { ...playingKeyboard() });
}

async function handleHint(ctx) {
  const awaiting = getAwaitingInput(ctx);
  if (!awaiting || awaiting.tool !== TOOL_NAME) return;

  const { history, used, requiredLetter, messageId } = awaiting.params;
  const usedSet = new Set(used);

  // Если игра только начинается (requiredLetter ещё нет), подсказываем букву,
  // на которую в словаре есть больше всего вариантов — так проще стартовать игру.
  const letter = requiredLetter || findBestOpeningLetter(usedSet);
  const hintCity = findBotCity(letter, usedSet);

  const hintText = hintCity
    ? `💡 Подходит: *${hintCity}* (на букву «${letter.toUpperCase()}»)`
    : `💡 Не нашёл в своём словаре город на букву «${letter.toUpperCase()}» — попробуйте свой вариант.`;

  await editGameMessage(ctx, messageId, `${renderState({ history, requiredLetter })}\n\n${hintText}`, {
    ...playingKeyboard(),
  });
}

function findBestOpeningLetter(usedSet) {
  const counts = new Map();
  CITIES.forEach((city) => {
    const normalized = normalizeWord(city);
    if (usedSet.has(normalized)) return;
    const letter = normalized.charAt(0);
    counts.set(letter, (counts.get(letter) || 0) + 1);
  });
  let bestLetter = 'м';
  let bestCount = 0;
  counts.forEach((count, letter) => {
    if (count > bestCount) {
      bestCount = count;
      bestLetter = letter;
    }
  });
  return bestLetter;
}

function registerActions(bot) {
  bot.action('fun:tool:cities', async (ctx) => {
    await ctx.answerCbQuery();
    await startGame(ctx);
  });

  bot.action('fun:cities:hint', async (ctx) => {
    await ctx.answerCbQuery('Подсказка не тратит ход');
    await handleHint(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleTextInput, validateUserCity, normalizeWord, computeNextLetter };
