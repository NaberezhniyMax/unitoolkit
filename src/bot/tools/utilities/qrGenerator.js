const QRCode = require('qrcode');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'qrGenerator';
const TITLE = '🔳 *QR Generator*';
const MAX_INPUT_LENGTH = 1500; // QR-код физически ограничен по ёмкости данных

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitText', {});
  await ctx.editMessageText(`${TITLE}\n\n✏️ Отправьте текст или ссылку, которую нужно закодировать:`, {
    parse_mode: 'Markdown',
    ...backOnly('main:utilities'),
  });
}

function registerActions(bot) {
  bot.action('utilities:tool:qrGenerator', async (ctx) => {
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
    const buffer = await QRCode.toBuffer(value, { width: 512, margin: 2 });
    await ctx.replyWithPhoto(
      { source: buffer, filename: `qr-${Date.now()}.png` },
      { ...backOnly('main:utilities') },
    );
  } catch (err) {
    console.error('QR generation error:', err);
    await ctx.reply(`${TITLE}\n\n❌ Не удалось сгенерировать QR-код.`, { parse_mode: 'Markdown', ...backOnly('main:utilities') });
  }
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
