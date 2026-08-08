const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'sortTools';
const TITLE = '🔀 *Sort Tools*';
const MAX_RESULT_LENGTH = 3500;

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const caseInsensitiveCollator = new Intl.Collator(undefined, { sensitivity: 'base' });

function countDigits(line) {
  return (line.match(/\d/g) || []).length;
}

function countWords(line) {
  return line.trim() ? line.trim().split(/\s+/).length : 0;
}

/**
 * Стабильная сортировка по числовому ключу (Array#sort нестабилен для равных ключей
 * в некоторых движках, а тут порядок одинаковых строк должен сохраняться как в исходнике).
 */
function sortByKey(lines, keyFn, direction = 1) {
  return lines
    .map((line, index) => ({ line, index, key: keyFn(line) }))
    .sort((a, b) => (a.key - b.key) * direction || a.index - b.index)
    .map((item) => item.line);
}

function shuffle(lines) {
  const result = [...lines];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const SORT_MODES = {
  az: {
    label: 'A → Z',
    fn: (lines) => [...lines].sort((a, b) => a.localeCompare(b)),
  },
  za: {
    label: 'Z → A',
    fn: (lines) => [...lines].sort((a, b) => b.localeCompare(a)),
  },
  lengthAsc: {
    label: '📏 По длине строки ↑',
    fn: (lines) => sortByKey(lines, (l) => l.trim().length, 1),
  },
  lengthDesc: {
    label: '📏 По длине строки ↓',
    fn: (lines) => sortByKey(lines, (l) => l.trim().length, -1),
  },
  wordCount: {
    label: '🔤 По количеству слов',
    fn: (lines) => sortByKey(lines, countWords, 1),
  },
  charCount: {
    label: '🔢 По количеству символов',
    fn: (lines) => sortByKey(lines, (l) => l.length, 1),
  },
  digitCount: {
    label: '#️⃣ По количеству чисел',
    fn: (lines) => sortByKey(lines, countDigits, 1),
  },
  firstLetter: {
    label: '🔠 По первой букве',
    fn: (lines) => [...lines].sort((a, b) => a.trim().charAt(0).localeCompare(b.trim().charAt(0))),
  },
  lastChar: {
    label: '🔡 По последнему символу',
    fn: (lines) => [...lines].sort((a, b) => {
      const at = a.trim();
      const bt = b.trim();
      return at.charAt(at.length - 1).localeCompare(bt.charAt(bt.length - 1));
    }),
  },
  natural: {
    label: '🔢 Натуральная сортировка (file2, file10)',
    fn: (lines) => [...lines].sort(naturalCollator.compare),
  },
  caseInsensitive: {
    label: '🔡 Без учёта регистра',
    fn: (lines) => [...lines].sort(caseInsensitiveCollator.compare),
  },
  random: {
    label: '🎲 Случайная сортировка',
    fn: shuffle,
  },
  shuffle: {
    label: '🔀 Перемешивание (Shuffle)',
    fn: shuffle,
  },
};

function modeMenuKeyboard() {
  const rows = Object.entries(SORT_MODES).map(([key, mode]) => [Markup.button.callback(mode.label, `sort:mode:${key}`)]);
  rows.push([Markup.button.callback('⬅ Назад', 'documents:home')]);
  return Markup.inlineKeyboard(rows);
}

async function showModeMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE}\n\nОтсортирует строки присланного текста. Выберите способ сортировки:`, {
    parse_mode: 'Markdown',
    ...modeMenuKeyboard(),
  });
}

async function askForLines(ctx, modeKey) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitLines', { modeKey });
  await ctx.editMessageText(
    `${TITLE}\n\nСпособ: *${SORT_MODES[modeKey].label}*\n\n✏️ Отправьте текст — каждая строка будет отсортирована отдельно (перенос строки — Shift+Enter):`,
    { parse_mode: 'Markdown', ...backOnly('doc:tool:sortTools') },
  );
}

async function showResult(ctx, modeKey, text) {
  clearAwaitingInput(ctx);
  const lines = text.split('\n').filter((line) => line.trim().length > 0);

  if (lines.length < 2) {
    await ctx.reply(`${TITLE}\n\n⚠️ Нужно как минимум 2 непустые строки для сортировки.`, {
      parse_mode: 'Markdown',
      ...backOnly('doc:tool:sortTools'),
    });
    return;
  }

  const mode = SORT_MODES[modeKey];
  const sorted = mode.fn(lines).join('\n');
  const trimmed = sorted.length > MAX_RESULT_LENGTH ? `${sorted.slice(0, MAX_RESULT_LENGTH)}\n...(обрезано)` : sorted;

  await ctx.reply(`${TITLE}\n\n✅ Результат (${mode.label}):\n\n\`\`\`\n${trimmed}\n\`\`\``, {
    parse_mode: 'Markdown',
    ...backOnly('documents:home'),
  });
}

function registerActions(bot) {
  bot.action('doc:tool:sortTools', async (ctx) => {
    await ctx.answerCbQuery();
    await showModeMenu(ctx);
  });

  Object.keys(SORT_MODES).forEach((modeKey) => {
    bot.action(`sort:mode:${modeKey}`, async (ctx) => {
      await ctx.answerCbQuery();
      await askForLines(ctx, modeKey);
    });
  });
}

async function handleTextInput(ctx, text) {
  const { params } = ctx.session.awaitingInput;
  await showResult(ctx, params.modeKey, text);
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
