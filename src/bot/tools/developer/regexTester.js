const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'regexTester';
const TITLE = '🔍 *Regex Tester*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitPattern', {});
  await ctx.editMessageText(`${TITLE}\n\n✏️ Отправьте регулярное выражение (без слешей), например: \`^[a-z0-9]+$\``, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

async function askForTestString(ctx, pattern) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitString', { pattern });
  await ctx.editMessageText(`${TITLE}\n\nШаблон: \`${pattern}\`\n\n✏️ Теперь отправьте строку для проверки:`, {
    parse_mode: 'Markdown',
    ...backOnly('dev:tool:regex'),
  });
}

async function showResult(ctx, pattern, testString) {
  let regex;
  try {
    regex = new RegExp(pattern);
  } catch (err) {
    clearAwaitingInput(ctx);
    await ctx.reply(`${TITLE}\n\n⚠️ Некорректное регулярное выражение.`, {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    });
    return;
  }

  const isMatch = regex.test(testString);
  const matches = testString.match(new RegExp(pattern, 'g'));
  const matchesText = matches && matches.length ? matches.map((m) => `\`${m}\``).join(', ') : 'нет совпадений';

  clearAwaitingInput(ctx);
  await ctx.reply(
    `${TITLE}\n\nШаблон: \`${pattern}\`\nСтрока: \`${testString}\`\n\n${isMatch ? '✅ Совпадение найдено' : '❌ Совпадений нет'}\nНайдено: ${matchesText}`,
    {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    },
  );
}

function registerActions(bot) {
  bot.action('dev:tool:regex', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  const { step, params } = ctx.session.awaitingInput;
  if (step === 'awaitPattern') {
    await askForTestString(ctx, text.trim());
    return;
  }
  if (step === 'awaitString') {
    await showResult(ctx, params.pattern, text);
  }
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
