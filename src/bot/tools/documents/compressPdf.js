const fs = require('fs/promises');
const path = require('path');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir, formatBytes } = require('../../../utils/fileUtils');
const { runBinary, ToolUnavailableError } = require('../../../utils/systemTools');
const { convertWithFallback } = require('../../../services/convert');

const TOOL_NAME = 'compressPdf';
const TITLE = '🗜 *Compress PDF*';

async function startFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', {});
  await ctx.editMessageText(
    `${TITLE}\n\nОтправьте PDF - бот пересожмёт встроенные изображения, чтобы уменьшить размер файла.\n\nОграничение размера: 20 МБ.`,
    { parse_mode: 'Markdown', ...backOnly('documents:pdf') },
  );
}

// Раньше здесь был единственный проход через Ghostscript с настройкой /ebook и
// результат отправлялся пользователю без проверки, действительно ли файл стал
// меньше. /ebook в основном занимается передискретизацией растровых изображений —
// для PDF без картинок (или с уже сжатыми картинками), что типично для конспектов
// и документов, экспортированных из Word/LibreOffice, размер почти не менялся, а
// иногда результат оказывался даже чуть БОЛЬШЕ исходника (pdfwrite переписывает
// структуру файла), при этом бот всё равно бодро писал "Экономия: 0%" — отсюда и
// ощущение, что сжатие не работает. Теперь пробуем несколько уровней сжатия по
// возрастанию агрессивности и в конце гарантированно оставляем самый маленький
// результат; если ни один вариант не выигрывает у оригинала, честно сообщаем об этом.

const GHOSTSCRIPT_PROFILES = [
  { settings: '/ebook', label: 'стандартное' }, // ~150dpi, разумный баланс качества и размера
  { settings: '/screen', label: 'сильное' }, // ~72dpi, максимальное сжатие изображений
];

async function compressWithGhostscript(inputPath, outputPath, settings) {
  await runBinary('gs', [
    '-sDEVICE=pdfwrite',
    '-dCompatibilityLevel=1.4',
    `-dPDFSETTINGS=${settings}`,
    '-dNOPAUSE',
    '-dQUIET',
    '-dBATCH',
    '-dDetectDuplicateImages=true',
    '-dCompressFonts=true',
    `-sOutputFile=${outputPath}`,
    inputPath,
  ]);
}

/**
 * Дополнительный проход через qpdf — пересобирает структуру файла (object streams,
 * компрессия потоков). Слабее, чем Ghostscript, для картинок, но иногда выигрывает
 * у него на текстовых PDF без растровых изображений.
 */
async function compressWithQpdf(inputPath, outputPath) {
  await runBinary('qpdf', ['--optimize-images', '--object-streams=generate', inputPath, outputPath]);
}

/**
 * Пробует по очереди несколько стратегий сжатия и возвращает путь к самому
 * маленькому из полученных файлов (либо к оригиналу, если никто не выиграл).
 * @returns {Promise<{ path: string, size: number, usedFallback: boolean }>}
 */
async function compressBestEffort(inputPath, workDir, originalSize) {
  let best = { path: inputPath, size: originalSize, usedFallback: false };
  let ghostscriptAvailable = true;

  for (let i = 0; i < GHOSTSCRIPT_PROFILES.length; i += 1) {
    const { settings } = GHOSTSCRIPT_PROFILES[i];
    const candidatePath = path.join(workDir, `gs-${i}.pdf`);
    try {
      // eslint-disable-next-line no-await-in-loop
      await compressWithGhostscript(inputPath, candidatePath, settings);
      // eslint-disable-next-line no-await-in-loop
      const stat = await fs.stat(candidatePath);
      if (stat.size < best.size) {
        best = { path: candidatePath, size: stat.size, usedFallback: false };
      }
    } catch (err) {
      if (err instanceof ToolUnavailableError) {
        ghostscriptAvailable = false;
        break;
      }
      // Одна из профилей не сработала (например, повреждённый PDF под конкретной
      // настройкой) — пробуем следующую, а не обрываем всю операцию.
    }
  }

  try {
    const qpdfPath = path.join(workDir, 'qpdf.pdf');
    await compressWithQpdf(inputPath, qpdfPath);
    const stat = await fs.stat(qpdfPath);
    if (stat.size < best.size) {
      best = { path: qpdfPath, size: stat.size, usedFallback: false };
    }
  } catch (err) {
    // qpdf недоступен или отказался обрабатывать файл — не критично, у нас уже
    // может быть результат от Ghostscript.
  }

  if (best.path === inputPath) {
    best.usedFallback = true;
    if (!ghostscriptAvailable) throw new ToolUnavailableError('gs');
  }

  return best;
}

async function handleFileInput(ctx, file) {
  try {
    const originalStat = await fs.stat(file.localPath);

    // Сначала облако (результат принимается, только если файл реально стал меньше), затем Ghostscript/qpdf на сервере.
    let localBest = null;
    const converted = await convertWithFallback('compressPdf', {
      inputPath: file.localPath,
      fileName: file.fileName,
      outDir: file.workDir,
      accept: async (outPath) => (await fs.stat(outPath)).size < originalStat.size,
      local: async () => {
        localBest = await compressBestEffort(file.localPath, file.workDir, originalStat.size);
        return localBest.path;
      },
    });
    const best = converted.via === 'local'
      ? localBest
      : { path: converted.path, size: (await fs.stat(converted.path)).size, usedFallback: false };

    const resultBytes = await fs.readFile(best.path);

    if (best.usedFallback) {
      await ctx.replyWithDocument(
        { source: resultBytes, filename: 'compressed.pdf' },
        {
          caption: `⚠️ Не удалось уменьшить размер: файл уже оптимально сжат (или не содержит изображений, которые можно пересжать).\nРазмер: ${formatBytes(originalStat.size)}`,
          ...backOnly('documents:pdf'),
        },
      );
      return;
    }

    const savedPercent = Math.round((1 - best.size / originalStat.size) * 100);
    await ctx.replyWithDocument(
      { source: resultBytes, filename: 'compressed.pdf' },
      {
        caption: `✅ Готово.\nБыло: ${formatBytes(originalStat.size)}\nСтало: ${formatBytes(best.size)}\nЭкономия: ${savedPercent}%`,
        ...backOnly('documents:pdf'),
      },
    );
  } catch (err) {
    console.error('compressPdf error:', err);
    if (err instanceof ToolUnavailableError) {
      await ctx.reply('⚠️ Сжатие PDF временно недоступно: на сервере cломался Ghostscript.', backOnly('documents:pdf'));
    } else {
      await ctx.reply('⚠️ Не удалось сжать документ. Проверьте, что это корректный PDF.', backOnly('documents:pdf'));
    }
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

function registerActions(bot) {
  bot.action('doc:tool:compressPdf', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx);
  });
}

module.exports = { TOOL_NAME, registerActions, handleFileInput };
