const { Markup } = require('telegraf');
const path = require('path');
const {
  setAwaitingInput,
  clearAwaitingInput,
  getAwaitingInput,
  getPendingAttachment,
  clearPendingAttachment,
} = require('../../../../utils/session');
const { downloadTelegramFile, createWorkDir } = require('../../../../utils/fileUtils');
const {
  isSupportedFile,
  formatSupportedFormats,
  buildBackKeyboard,
  cleanupFiles,
  describeFile,
} = require('./mediaUtils');
const { processMedia } = require('./mediaProcessor');
const { sendResult, getBackCallback } = require('./mediaResultSender');
const { countOperation } = require('../../../../utils/operations');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../../utils/progressMessage');
const { sectionsForMediaType } = require('../../../../utils/fileToolCompat');


/**
 * Если пользователь недавно прислал файл "просто так" (сработало автоопределение вложения)
 * и его тип подходит текущему инструменту — скачивает и возвращает его, чтобы не просить
 * прислать файл повторно. Возвращает null, если переиспользовать нечего.
 */
async function tryConsumePendingAttachment(ctx, config) {
  const pending = getPendingAttachment(ctx);
  if (!pending) return null;
  if (!sectionsForMediaType(config.mediaType).includes(pending.sectionKey)) return null;

  clearPendingAttachment(ctx);

  try {
    const workDir = await createWorkDir();
    const fileName = pending.fileName || `file-${Date.now()}`;
    const localPath = path.join(workDir, fileName);
    await downloadTelegramFile(ctx, pending.fileId, localPath);
    return { localPath, workDir, fileName, mimeType: pending.mimeType, fileSize: pending.fileSize };
  } catch (err) {
    console.error('Не удалось переиспользовать ранее присланный файл:', err);
    return null;
  }
}

// Из кнопки редактируем текущее сообщение бота, из слэш-команды редактировать нечего
// (callbackQuery нет) - тогда отправляем новое сообщение.
async function respond(ctx, text, extra) {
  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, extra);
    return;
  }
  await ctx.reply(text, extra);
}

function getActionCallback(config) {
  return `media:tool:${config.key}`;
}

function buildPrompt(config) {
  return [
    `${config.title}`,
    '',
    ...(config.hideDescription ? [] : [config.description, '']),
    `Поддерживаемые форматы: ${formatSupportedFormats(config.mediaType)}.`,
    'Максимальный размер файла: 20 МБ.',
    ...(config.captionHint ? ['', config.captionHint] : []),
    '',
    config.multi ? 'Отправьте файлы по очереди, затем нажмите «Обработать».' : 'Отправьте файл для обработки.',
  ].join('\n');
}

function progressKeyboard(config, count) {
  const rows = [];
  if (config.multi && count >= 2) {
    rows.push([Markup.button.callback('✅ Обработать', `media:${config.key}:process`)]);
  }
  rows.push([Markup.button.callback('❌ Отмена', `media:${config.key}:cancel`)]);
  rows.push([Markup.button.callback('⬅ Назад', getBackCallback(config))]);
  return Markup.inlineKeyboard(rows);
}

function presetKeyboard(config) {
  const rows = config.presets.map((preset) => [
    Markup.button.callback(preset.label, `media:tool:${config.key}:preset:${preset.value}`),
  ]);
  if (config.customValueInput) {
    rows.push([Markup.button.callback(config.customValueInput.buttonLabel || '✏️ Своё значение', `media:tool:${config.key}:customPreset`)]);
  }
  rows.push([Markup.button.callback('⬅ Назад', getBackCallback(config))]);
  return Markup.inlineKeyboard(rows);
}

async function showPresetPicker(ctx, config) {
  clearAwaitingInput(ctx);
  await respond(
    ctx,
    [`${config.title}`, '', config.presetPrompt || 'Выберите значение:'].join('\n'),
    { parse_mode: 'Markdown', ...presetKeyboard(config) },
  );
}

async function askForCustomPresetValue(ctx, config) {
  setAwaitingInput(ctx, config.toolName, 'awaitCustomPresetValue', {});
  await ctx.editMessageText(
    `${config.title}\n\n${config.customValueInput.prompt}`,
    { parse_mode: 'Markdown', ...buildBackKeyboard(getActionCallback(config)) },
  );
}

async function askForFileWithPreset(ctx, config, preset) {
  setAwaitingInput(ctx, config.toolName, 'awaitFile', { preset });
  await respond(ctx, buildPrompt(config), {
    parse_mode: 'Markdown',
    ...progressKeyboard(config, 0),
  });
}

// Как и askForFileWithPreset, но отправляет НОВОЕ сообщение (ctx.reply), а не редактирует
// текущее — используется, когда шаг вызван из текстового ввода (после кастомного числового
// значения), а не из нажатия кнопки, поэтому редактируемого сообщения от бота ещё нет.
async function askForFileWithPresetViaReply(ctx, config, preset) {
  setAwaitingInput(ctx, config.toolName, 'awaitFile', { preset });
  await ctx.reply(buildPrompt(config), {
    parse_mode: 'Markdown',
    ...progressKeyboard(config, 0),
  });
}

/**
 * @param {object} [options]
 * @param {string|number} [options.preset] - заранее выбранное значение пресета (например 'png'
 *   для /topng): picker пропускается, сразу ждём файл с этим значением.
 */
async function startFlow(ctx, config, options = {}) {
  if (config.presets && options.preset !== undefined) {
    await askForFileWithPreset(ctx, config, options.preset);
    return;
  }
  if (config.presets) {
    await showPresetPicker(ctx, config);
    return;
  }
  setAwaitingInput(ctx, config.toolName, config.multi ? 'awaitFiles' : 'awaitFile', { files: [] });

  // Некоторые инструменты (например Шакализатор) показывают картинку из
  // data/photo_assets прямо в "шапке" приглашения прислать файл — вместо простого
  // текстового сообщения отправляется фото с этим же текстом в подписи. Через
  // editMessageText превратить текстовое сообщение в фото нельзя, поэтому в этом
  // случае отправляется новое сообщение.
  if (config.headerImage && !ctx.isHeadless) {
    await ctx.replyWithPhoto(
      { source: config.headerImage },
      { caption: buildPrompt(config), parse_mode: 'Markdown', ...progressKeyboard(config, 0) },
    );
    return;
  }

  await respond(ctx, buildPrompt(config), {
    parse_mode: 'Markdown',
    ...progressKeyboard(config, 0),
  });
}

function createMediaTool(config) {
  async function handleSingleFile(ctx, file, params = {}) {
    if (!isSupportedFile(file, config.mediaType)) {
      await ctx.reply(`⚠️ Неподдерживаемый формат. Поддерживаются: ${formatSupportedFormats(config.mediaType)}.`, buildBackKeyboard(getBackCallback(config)));
      return;
    }

    const processingMessage = await sendProcessingMessage(ctx);

    try {
      const result = await processMedia(config, file, params);
      await deleteProcessingMessage(ctx, processingMessage);
      await sendResult(ctx, config, result, file);
    } catch (err) {
      console.error(`${config.key} error:`, err);
      await deleteProcessingMessage(ctx, processingMessage);
      await ctx.reply(`⚠️ Не удалось выполнить операцию. ${err.message}`, buildBackKeyboard(getBackCallback(config)));
    } finally {
      clearAwaitingInput(ctx);
      await cleanupFiles([file]);
    }
  }

  async function processMultipleFiles(ctx, files) {
    if (files.length < 2) {
      await ctx.reply('⚠️ Нужно отправить минимум 2 файла.', progressKeyboard(config, files.length));
      return;
    }

    const processingMessage = await sendProcessingMessage(ctx);

    try {
      const result = await config.processMultiple(files);
      await deleteProcessingMessage(ctx, processingMessage);
      await sendResult(ctx, config, result, files[0]);
      countOperation(ctx);
    } catch (err) {
      console.error(`${config.key} error:`, err);
      await deleteProcessingMessage(ctx, processingMessage);
      await ctx.reply(`⚠️ Не удалось выполнить операцию. ${err.message}`, buildBackKeyboard(getBackCallback(config)));
    } finally {
      clearAwaitingInput(ctx);
      await cleanupFiles(files);
    }
  }

  function registerActions(bot) {
    bot.action(getActionCallback(config), async (ctx) => {
      await ctx.answerCbQuery();

      if (!config.multi && !config.presets) {
        const reused = await tryConsumePendingAttachment(ctx, config);
        if (reused) {
          await ctx.reply(`📎 Использую ранее присланный файл: ${reused.fileName}`);
          await handleSingleFile(ctx, reused);
          return;
        }
      }

      await startFlow(ctx, config);
    });

    if (config.presets) {
      config.presets.forEach((preset) => {
        bot.action(`media:tool:${config.key}:preset:${preset.value}`, async (ctx) => {
          await ctx.answerCbQuery();
          await askForFileWithPreset(ctx, config, preset.value);
        });
      });

      if (config.customValueInput) {
        bot.action(`media:tool:${config.key}:customPreset`, async (ctx) => {
          await ctx.answerCbQuery();
          await askForCustomPresetValue(ctx, config);
        });
      }
    }

    bot.action(`media:${config.key}:cancel`, async (ctx) => {
      await ctx.answerCbQuery();
      const awaiting = getAwaitingInput(ctx);
      const files = awaiting?.params?.files || [];
      clearAwaitingInput(ctx);
      await cleanupFiles(files);
      await ctx.reply('Операция отменена.', buildBackKeyboard(getBackCallback(config)));
    });

    if (config.multi) {
      bot.action(`media:${config.key}:process`, async (ctx) => {
        await ctx.answerCbQuery();
        const awaiting = getAwaitingInput(ctx);
        await processMultipleFiles(ctx, awaiting?.params?.files || []);
      });
    }
  }

  async function handleFileInput(ctx, file) {
    if (config.multi) {
      if (!isSupportedFile(file, config.mediaType)) {
        await ctx.reply(`⚠️ Неподдерживаемый формат. Поддерживаются: ${formatSupportedFormats(config.mediaType)}.`, buildBackKeyboard(getBackCallback(config)));
        return;
      }

      const awaiting = getAwaitingInput(ctx);
      const files = [...(awaiting?.params?.files || []), file];
      setAwaitingInput(ctx, config.toolName, 'awaitFiles', { files });
      await ctx.reply(`${config.title}\n\n📎 Добавлен файл ${files.length}: ${describeFile(file)}`, {
        parse_mode: 'Markdown',
        ...progressKeyboard(config, files.length),
      });
      return;
    }

    const awaiting = getAwaitingInput(ctx);
    // Некоторые инструменты (например Resize) умеют доставать параметры из подписи
    // к присланному фото/файлу — они дополняют (не заменяют) параметры из awaiting.
    const captionParams = typeof config.parseCaption === 'function' ? config.parseCaption(file.caption) : null;
    const params = { ...(awaiting?.params || {}), ...(captionParams || {}) };
    await handleSingleFile(ctx, file, params);
  }

  async function handleTextInput(ctx, text) {
    const awaiting = getAwaitingInput(ctx);
    if (!awaiting || awaiting.step !== 'awaitCustomPresetValue') return;

    const parsed = config.customValueInput.parse(text);
    if (parsed === null || parsed === undefined) {
      await ctx.reply(
        `${config.title}\n\n⚠️ ${config.customValueInput.invalidMessage || 'Некорректное значение. Попробуйте ещё раз.'}`,
        { parse_mode: 'Markdown', ...buildBackKeyboard(getActionCallback(config)) },
      );
      return; // остаёмся на том же шаге ожидания, чтобы пользователь мог повторить ввод
    }

    await askForFileWithPresetViaReply(ctx, config, parsed);
  }

  return {
    TOOL_NAME: config.toolName,
    // Открывает инструмент без нажатия кнопки (используется слэш-командами, см. bot/commands).
    startFlow: (ctx, options) => startFlow(ctx, config, options),
    // Какие присланные ранее файлы можно подставить сюда автоматически (см. pendingInputHook)
    ACCEPTS_SECTIONS: sectionsForMediaType(config.mediaType),
    registerActions,
    handleFileInput,
    // handleTextInput подключаем только для инструментов с кастомным числовым вводом
    // (например Trim Audio) — иначе textInputRouter решит, что инструмент умеет
    // обрабатывать текст, и перестанет сбрасывать awaitingInput на случайный текст,
    // присланный вместо файла.
    ...(config.customValueInput ? { handleTextInput } : {}),
  };
}

module.exports = { createMediaTool };
