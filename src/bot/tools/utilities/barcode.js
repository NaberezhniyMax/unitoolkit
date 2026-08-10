const bwipjs = require('bwip-js');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'barcode';
const TITLE = '📊 *Barcode*';
const MAX_INPUT_LENGTH = 80;

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitText', {});
  await ctx.editMessageText(`${TITLE}\n\n✏️ Отправьте текст или код, который нужно закодировать (формат Code128 — поддерживает буквы, цифры и большинство символов):`, {
    parse_mode: 'Markdown',
    ...backOnly('main:utilities'),
  });
}

function registerActions(bot) {
  bot.action('utilities:tool:barcode', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  clearAwaitingInput(ctx);

  const value = String(text || '').trim();

  if (!value) {
    await ctx.reply(`${TITLE}\n\n⚠️ Текст не может быть пустым.`, { parse_mode: 'Markdown', ...backOnly('main:utilities') });
    return;
  }

  if (value.length > MAX_INPUT_LENGTH) {
    await ctx.reply(`${TITLE}\n\n⚠️ Слишком длинный текст (максимум ${MAX_INPUT_LENGTH} символов).`, {
      parse_mode: 'Markdown',
      ...backOnly('main:utilities'),
    });
    return;
  }

  try {
    const buffer = await bwipjs.toBuffer({
      bcid: 'code128',
      text: value,
      scale: 3,
      height: 12,
      includetext: true,
      textxalign: 'center',
    });

    await ctx.replyWithPhoto(
      { source: buffer, filename: `barcode-${Date.now()}.png` },
      { ...backOnly('main:utilities') },
    );
  } catch (err) {
    console.error('Barcode generation error:', err);
    await ctx.reply(`${TITLE}\n\n❌ Не удалось сгенерировать штрихкод. Проверьте, что текст содержит поддерживаемые символы.`, {
      parse_mode: 'Markdown',
      ...backOnly('main:utilities'),
    });
  }
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
