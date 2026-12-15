const fs = require('fs/promises');
const path = require('path');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { ToolUnavailableError } = require('../../../utils/systemTools');
const { sendProcessingMessage, deleteProcessingMessage } = require('../../../utils/progressMessage');
const { convertWithFallback } = require('../../../services/convert');
const { normalizeMarkdown, localToMarkdown, LOCAL_FORMATS } = require('../../../services/convert/markdown');

const TOOL_NAME = 'toMd';
const TITLE = '🧠 *To MD (LLM)*';

// Облако (CloudConvert) знает ещё epub, но локальный конвертер - нет, поэтому список общий и без него.
const FORMATS = LOCAL_FORMATS;
const VIA_LABEL = { cloudconvert: 'CloudConvert', ilovepdf: 'iLovePDF', local: 'локальный конвертер (структура упрощена)' };

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте документ (PDF, Word, ODT, RTF, TXT, HTML) - бот вернёт структурированный Markdown-файл: с заголовками, списками и таблицами там, где конвертер смог их распознать. Такой файл удобно загружать в нейросети.\n\nСканы без текстового слоя не распознаются - для них используйте «Содержимое PDF».\n\nОграничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:convert') },
  );
}

async function handleFileInput(ctx, file) {
  const ext = path.extname(file.fileName).slice(1).toLowerCase();
  // Блок с источником сверху (YAML) - водяной знак конвертера: включается только явно (переключатель в Mini App).
  const frontMatter = getAwaitingInput(ctx)?.params?.frontMatter === true;

  if (!FORMATS.includes(ext)) {
    await ctx.reply(`⚠️ Формат «${ext || 'без расширения'}» не поддерживается. Подойдут: ${FORMATS.filter((f) => f !== 'markdown').join(', ')}.`, backOnly('documents:convert'));
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
    return;
  }

  const processingMessage = await sendProcessingMessage(ctx, '⏳ Конвертирую в Markdown...');
  try {
    const { path: mdPath, via } = await convertWithFallback('toMarkdown', {
      inputPath: file.localPath,
      fileName: file.fileName,
      outDir: file.workDir,
      local: () => localToMarkdown(file.localPath, file.fileName, file.workDir),
    });

    const raw = await fs.readFile(mdPath, 'utf8');
    if (raw.replace(/\s+/g, '').length < 5) {
      await deleteProcessingMessage(ctx, processingMessage);
      await ctx.reply('⚠️ В документе не найден текст. Если это скан - воспользуйтесь «Содержимое PDF» (распознавание).', backOnly('documents:convert'));
      return;
    }

    const markdown = normalizeMarkdown(raw, { sourceName: file.fileName, via, frontMatter });
    await deleteProcessingMessage(ctx, processingMessage);
    await ctx.replyWithDocument(
      { source: Buffer.from(markdown, 'utf8'), filename: `${path.basename(file.fileName, path.extname(file.fileName))}.md` },
      { caption: `✅ Готово: Markdown, ${markdown.length.toLocaleString('ru-RU')} символов.\nКонвертер: ${VIA_LABEL[via] || via}`, ...backOnly('documents:convert') },
    );
  } catch (err) {
    await deleteProcessingMessage(ctx, processingMessage);
    console.error('toMd error:', err);
    if (err instanceof ToolUnavailableError) {
      await ctx.reply('⚠️ Конвертация в Markdown временно недоступна: облачные сервисы не отвечают, а на сервере нет нужного компонента.', backOnly('documents:convert'));
    } else {
      await ctx.reply('⚠️ Не удалось сконвертировать документ. Проверьте, что файл не повреждён и не защищён паролем.', backOnly('documents:convert'));
    }
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:toMd', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
