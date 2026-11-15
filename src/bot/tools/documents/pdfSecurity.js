const fs = require('fs/promises');
const path = require('path');
const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { runBinary, ToolUnavailableError } = require('../../../utils/systemTools');

const TOOL_NAME = 'pdfSecurity';
const TITLE = '🔒 *Защита PDF*';
const MENU_ACTION = 'doc:tool:pdfSecurity';

/** Единый пункт меню: сначала выбор операции (установить / снять пароль). */
async function showModeMenu(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE}\n\nВыберите операцию:`, {
    parse_mode: 'Markdown',
    ...Markup.inlineKeyboard([
      [Markup.button.callback('🔐 Установить пароль', 'pdfsec:mode:set')],
      [Markup.button.callback('🔓 Снять пароль', 'pdfsec:mode:remove')],
      [Markup.button.callback('⬅ Назад', 'documents:home')],
    ]),
  });
}

async function startFlow(ctx, mode) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitFile', { mode });
  const prompt = mode === 'set'
    ? 'Отправьте PDF, который нужно защитить паролем.'
    : 'Отправьте PDF, с которого нужно снять пароль.';
  await ctx.editMessageText(`${TITLE}\n\n${prompt}\n\nОграничение размера: 20 МБ.`, {
    parse_mode: 'Markdown',
    ...backOnly(MENU_ACTION),
  });
}

async function askForPassword(ctx, file, mode) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitPassword', { file, mode });
  const prompt = mode === 'set'
    ? '✏️ Придумайте пароль для документа:'
    : '✏️ Введите текущий пароль документа:';
  await ctx.reply(`${TITLE}\n\n${prompt}`, { parse_mode: 'Markdown', ...backOnly(MENU_ACTION) });
}

async function setPassword(inputPath, outputPath, password) {
  await runBinary('qpdf', ['--encrypt', password, password, '256', '--', inputPath, outputPath]);
}

async function removePassword(inputPath, outputPath, password) {
  await runBinary('qpdf', [`--password=${password}`, '--decrypt', inputPath, outputPath]);
}

async function processPassword(ctx, file, mode, password) {
  const outputPath = path.join(file.workDir, mode === 'set' ? 'protected.pdf' : 'unlocked.pdf');

  if (mode === 'set') {
    await setPassword(file.localPath, outputPath, password);
  } else {
    await removePassword(file.localPath, outputPath, password);
  }

  const resultBytes = await fs.readFile(outputPath);
  const caption = mode === 'set' ? '✅ Пароль установлен.' : '✅ Пароль снят.';
  await ctx.replyWithDocument(
    { source: resultBytes, filename: path.basename(outputPath) },
    { caption, ...backOnly('documents:home') },
  );
}

function registerActions(bot) {
  bot.action(MENU_ACTION, async (ctx) => {
    await ctx.answerCbQuery();
    await showModeMenu(ctx);
  });

  bot.action(/^pdfsec:mode:(set|remove)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await startFlow(ctx, ctx.match[1]);
  });
}

async function handleFileInput(ctx, file) {
  const awaiting = getAwaitingInput(ctx);
  const { mode } = awaiting.params;
  await askForPassword(ctx, file, mode);
}

async function handleTextInput(ctx, text) {
  const { params } = getAwaitingInput(ctx);
  const { file, mode } = params;
  const password = text.trim();

  if (!password) {
    await ctx.reply('⚠️ Пароль не может быть пустым.', backOnly('documents:home'));
    return;
  }

  try {
    await processPassword(ctx, file, mode, password);
  } catch (err) {
    console.error('pdfSecurity error:', err);
    if (err instanceof ToolUnavailableError) {
      await ctx.reply('⚠️ Работа с паролями PDF временно недоступна: на сервере не установлен qpdf.', backOnly('documents:home'));
    } else if (mode === 'remove' && /invalid password|password/i.test(err.message)) {
      await ctx.reply('❌ Неверный пароль. Снятие защиты возможно только при корректном текущем пароле.', backOnly('documents:home'));
    } else {
      await ctx.reply('⚠️ Не удалось обработать документ.', backOnly('documents:home'));
    }
  } finally {
    clearAwaitingInput(ctx);
    await cleanupWorkDir(file.workDir);
  }
}

module.exports = { TOOL_NAME, registerActions, handleFileInput, handleTextInput };
