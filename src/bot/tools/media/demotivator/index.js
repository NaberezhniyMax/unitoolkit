const { backOnly } = require('../../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../../utils/session');
const { cleanupWorkDir } = require('../../../../utils/fileUtils');
const { isSupportedFile } = require('../common/mediaUtils');
const { renderDemotivator } = require('./demotivatorRenderer');

const TOOL_NAME = 'demotivator';
const TITLE = '📉 *Demotivator*';
const MAX_TITLE_LENGTH = 60;
const MAX_CAPTION_LENGTH = 200;
const BACK_CALLBACK = 'main:images';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitPhoto', {});
  await ctx.editMessageText(`${TITLE}\n\n✏️ Пришлите фото, из которого сделать демотиватор:`, {
    parse_mode: 'Markdown',
    ...backOnly(BACK_CALLBACK),
  });
}

async function handleFileInput(ctx, file) {
  if (!isSupportedFile(file, 'image')) {
    await cleanupWorkDir(file.workDir);
    await ctx.reply(`${TITLE}\n\n⚠️ Это не похоже на изображение. Пришлите JPG, PNG или WEBP.`, {
      parse_mode: 'Markdown',
      ...backOnly(BACK_CALLBACK),
    });
    return;
  }

  setAwaitingInput(ctx, TOOL_NAME, 'awaitTitle', { photoPath: file.localPath, workDir: file.workDir });
  await ctx.reply(`${TITLE}\n\n✏️ Введите заголовок демотиватора (например: "ПРОКРАСТИНАЦИЯ"):`, {
    parse_mode: 'Markdown',
    ...backOnly(BACK_CALLBACK),
  });
}

async function handleTextInput(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  const params = awaiting?.params || {};

  if (awaiting.step === 'awaitTitle') {
    const title = String(text || '').trim().slice(0, MAX_TITLE_LENGTH);
    if (!title) {
      await ctx.reply(`${TITLE}\n\n⚠️ Заголовок не может быть пустым. Попробуйте ещё раз:`, {
        parse_mode: 'Markdown',
        ...backOnly(BACK_CALLBACK),
      });
      return;
    }

    setAwaitingInput(ctx, TOOL_NAME, 'awaitCaption', { ...params, title });
    await ctx.reply(`${TITLE}\n\n✏️ Теперь введите подпись под заголовком (или отправьте "-", чтобы оставить её пустой):`, {
      parse_mode: 'Markdown',
      ...backOnly(BACK_CALLBACK),
    });
    return;
  }

  if (awaiting.step === 'awaitCaption') {
    const rawCaption = String(text || '').trim();
    const caption = rawCaption === '-' ? '' : rawCaption.slice(0, MAX_CAPTION_LENGTH);

    clearAwaitingInput(ctx);

    try {
      const buffer = await renderDemotivator(params.photoPath, params.title, caption);
      const outputName = `demotivator-${Date.now()}.png`;

      await ctx.replyWithPhoto(
        { source: buffer, filename: outputName },
        { ...backOnly(BACK_CALLBACK) },
      );
    } catch (err) {
      console.error('Ошибка генерации демотиватора:', err);
      await ctx.reply(`${TITLE}\n\n❌ Не удалось сгенерировать демотиватор. Попробуйте другое фото.`, {
        parse_mode: 'Markdown',
        ...backOnly(BACK_CALLBACK),
      });
    } finally {
      await cleanupWorkDir(params.workDir);
    }
  }
}

function registerActions(bot) {
  bot.action('media:tool:demotivator', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput, handleTextInput };
