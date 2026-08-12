const fs = require('fs/promises');
const XLSX = require('xlsx');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');

const TOOL_NAME = 'xlsxViewer';
const TITLE = '📊 *Excel*';
const PREVIEW_ROWS = 15;
const PREVIEW_COLS = 8;

const MODE_PROMPTS = {
  view: 'Отправьте .xlsx файл - бот покажет предпросмотр первого листа.',
  listSheets: 'Отправьте .xlsx файл - бот пришлёт список всех листов.',
  exportSheet: 'Отправьте .xlsx файл - затем укажите, какой лист экспортировать в CSV.',
};

async function startFlow(ctx, mode) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', { mode });
  await ctx.editMessageText(`${TITLE}\n\n${MODE_PROMPTS[mode]}\n\nОграничение размера: 20 МБ.`, {
    parse_mode: 'Markdown',
    ...backOnly('documents:excel'),
  });
}

function formatPreview(worksheet) {
  const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
  const preview = rows.slice(0, PREVIEW_ROWS).map((row) => row.slice(0, PREVIEW_COLS)
    .map((cell) => String(cell))
    .join(' | '));

  const truncatedNote = rows.length > PREVIEW_ROWS ? `\n... и ещё ${rows.length - PREVIEW_ROWS} строк` : '';
  return `\`\`\`\n${preview.join('\n')}\n\`\`\`${truncatedNote}`;
}

async function showView(ctx, workbook) {
  const firstSheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[firstSheetName];
  const preview = formatPreview(worksheet);

  await ctx.reply(`${TITLE}\n\n✅ Лист «${firstSheetName}»:\n\n${preview}`, {
    parse_mode: 'Markdown',
    ...backOnly('documents:excel'),
  });
}

async function showSheetList(ctx, workbook) {
  const list = workbook.SheetNames.map((name, i) => `${i + 1}. ${name}`).join('\n');
  await ctx.reply(`${TITLE}\n\n✅ Листы в файле (${workbook.SheetNames.length}):\n\n${list}`, {
    parse_mode: 'Markdown',
    ...backOnly('documents:excel'),
  });
}

async function askForSheetName(ctx, file, workbook) {
  const list = workbook.SheetNames.map((name, i) => `${i + 1}. ${name}`).join('\n');
  setAwaitingInput(ctx, TOOL_NAME, 'awaitSheetName', { file, sheetNames: workbook.SheetNames });
  await ctx.reply(`${TITLE}\n\nДоступные листы:\n${list}\n\n✏️ Отправьте название или номер листа для экспорта:`, {
    parse_mode: 'Markdown',
    ...backOnly('documents:excel'),
  });
}

async function exportSheetAsCsv(ctx, file, workbook, sheetSelector) {
  const trimmed = sheetSelector.trim();
  const byIndex = Number(trimmed);
  const sheetName = Number.isInteger(byIndex) && byIndex >= 1 && byIndex <= workbook.SheetNames.length
    ? workbook.SheetNames[byIndex - 1]
    : workbook.SheetNames.find((name) => name.toLowerCase() === trimmed.toLowerCase());

  if (!sheetName) {
    await ctx.reply('⚠️ Лист с таким названием или номером не найден.', backOnly('documents:excel'));
    return;
  }

  const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName]);
  await ctx.replyWithDocument(
    { source: Buffer.from(csv, 'utf8'), filename: `${sheetName}.csv` },
    { caption: `✅ Лист «${sheetName}» экспортирован в CSV.`, ...backOnly('documents:excel') },
  );
}

function registerActions(bot) {
  bot.action('doc:tool:xlsxView', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx, 'view');
  });

  bot.action('doc:tool:xlsxListSheets', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx, 'listSheets');
  });

  bot.action('doc:tool:xlsxExportSheet', async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx, 'exportSheet');
  });
}

async function handleFileInput(ctx, file) {
  const awaiting = getAwaitingInput(ctx);
  const { mode } = awaiting.params;

  try {
    const buffer = await fs.readFile(file.localPath);
    const workbook = XLSX.read(buffer, { type: 'buffer' });

    if (mode === 'view') {
      await showView(ctx, workbook);
      clearAwaitingInput(ctx);
      await cleanupWorkDir(file.workDir);
      return;
    }

    if (mode === 'listSheets') {
      await showSheetList(ctx, workbook);
      clearAwaitingInput(ctx);
      await cleanupWorkDir(file.workDir);
      return;
    }

    // exportSheet — переходим на следующий шаг (ждём название листа), файл пока не удаляем
    await askForSheetName(ctx, file, workbook);
  } catch (err) {
    console.error('xlsxViewer error:', err);
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
    await ctx.reply('⚠️ Не удалось прочитать файл. Проверьте, что это корректный .xlsx файл.', backOnly('documents:excel'));
  }
}

async function handleTextInput(ctx, text) {
  const { params } = getAwaitingInput(ctx);
  const { file } = params;

  try {
    const buffer = await fs.readFile(file.localPath);
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    await exportSheetAsCsv(ctx, file, workbook, text);
  } catch (err) {
    console.error('xlsxViewer export error:', err);
    await ctx.reply('⚠️ Не удалось экспортировать лист.', backOnly('documents:excel'));
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

module.exports = { TOOL_NAME, registerActions, handleFileInput, handleTextInput };
