const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');

const TOOL_NAME = 'jwtDecoder';
const TITLE = '🎫 *JWT Decoder*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitToken', {});
  await ctx.editMessageText(`${TITLE}\n\n✏️ Отправьте JWT токен для декодирования:`, {
    parse_mode: 'Markdown',
    ...backOnly('main:developer'),
  });
}

function decodeBase64Url(segment) {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function decodeJwt(token) {
  const parts = token.trim().split('.');
  if (parts.length < 2) throw new Error('invalid token structure');
  const header = JSON.parse(decodeBase64Url(parts[0]));
  const payload = JSON.parse(decodeBase64Url(parts[1]));
  return { header, payload };
}

async function showResult(ctx, token) {
  let decoded;
  try {
    decoded = decodeJwt(token);
  } catch (err) {
    clearAwaitingInput(ctx);
    await ctx.reply(`${TITLE}\n\n⚠️ Не удалось декодировать токен. Проверьте формат JWT.`, {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    });
    return;
  }

  clearAwaitingInput(ctx);
  const headerText = JSON.stringify(decoded.header, null, 2);
  const payloadText = JSON.stringify(decoded.payload, null, 2);
  await ctx.reply(
    `${TITLE}\n\n📋 Header:\n\`\`\`\n${headerText}\n\`\`\`\n\n📦 Payload:\n\`\`\`\n${payloadText}\n\`\`\`\n\n⚠️ Подпись не проверяется (только декодирование).`,
    {
      parse_mode: 'Markdown',
      ...backOnly('main:developer'),
    },
  );
}

function registerActions(bot) {
  bot.action('dev:tool:jwt', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

async function handleTextInput(ctx, text) {
  await showResult(ctx, text);
}

module.exports = { TOOL_NAME, registerActions, handleTextInput };
