const { backOnly } = require('../../keyboards/navigationKeyboard');
const { createView } = require('./common/messageView');

const TOOL_NAME = 'randomCat';
const TITLE = '🐱 *Случайный котик*';
const API_URL = 'https://cataas.com/cat';
const REQUEST_TIMEOUT_MS = 10000;

/**
 * Скачивает случайное изображение кота с cataas.com.
 * @returns {Promise<Buffer>}
 */
async function fetchRandomCat() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    // cataas.com/cat без параметров каждый раз отдаёт новое случайное изображение.
    const response = await fetch(API_URL, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } finally {
    clearTimeout(timer);
  }
}

async function showRandomCat(ctx, { viaCommand = false } = {}) {
  const view = createView(ctx, viaCommand);
  await view.show(`⏳ Ловлю случайного котика на улице...`, { parse_mode: 'Markdown' });

  try {
    const buffer = await fetchRandomCat();
    await ctx.replyWithPhoto(
      { source: buffer, filename: `cat-${Date.now()}.jpg` },
      { caption: TITLE, parse_mode: 'Markdown', ...backOnly('fun:home') },
    );
    await view.remove();
  } catch (err) {
    console.error('randomCat error:', err);
    await view.show(`${TITLE}\n\n❌ Не удалось поймать котика. Возможно api сломался`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  }
}

function registerActions(bot) {
  bot.action('fun:tool:randomCat', async (ctx) => {
    await ctx.answerCbQuery();
    await showRandomCat(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, showRandomCat };
