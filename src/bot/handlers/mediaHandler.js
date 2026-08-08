const { getVideoMenuKeyboard } = require('../keyboards/videoKeyboard');
const { getAudioMenuKeyboard } = require('../keyboards/audioKeyboard');
const { getImagesMenuKeyboard } = require('../keyboards/imagesKeyboard');
const {
  MEDIA_VIDEO_MENU_MESSAGE,
  MEDIA_AUDIO_MENU_MESSAGE,
  MEDIA_IMAGES_MENU_MESSAGE,
} = require('../../utils/messages');
const { clearAwaitingInput } = require('../../utils/session');
const { renderMenu } = require('../../utils/navigation');
const mediaTools = require('../tools/media');

// Video/Audio/Images открываются напрямую из главного меню (main:video/audio/images) —
// промежуточного экрана "Media" больше нет.
const CATEGORY_MENUS = {
  video: { message: MEDIA_VIDEO_MENU_MESSAGE, keyboard: getVideoMenuKeyboard },
  audio: { message: MEDIA_AUDIO_MENU_MESSAGE, keyboard: getAudioMenuKeyboard },
  images: { message: MEDIA_IMAGES_MENU_MESSAGE, keyboard: getImagesMenuKeyboard },
};

function registerMediaHandlers(bot) {
  Object.entries(CATEGORY_MENUS).forEach(([category, { message, keyboard }]) => {
    bot.action(`main:${category}`, async (ctx) => {
      clearAwaitingInput(ctx);
      await ctx.answerCbQuery();
      await renderMenu(ctx, message, {
        parse_mode: 'Markdown',
        ...keyboard(),
      });
    });
  });

  Object.values(mediaTools).forEach((tool) => {
    tool.registerActions(bot);
  });
}

module.exports = { registerMediaHandlers };
