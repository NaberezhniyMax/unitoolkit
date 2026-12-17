const { setAwaitingInput, clearAwaitingInput } = require('../../utils/session');
const { describeMessageFile } = require('../../utils/incomingFile');
const { isAdminCtx } = require('../../utils/admins');
const { isSectionEnabled } = require('../../utils/toolAvailability');

// /extract <страницы> - извлечь страницы из PDF (через API iLovePDF, при сбое - на сервере).
//   /extract 1-3,5      с прикреплённым PDF (в подписи) или ответом на PDF - результат сразу;
//   /extract 1-3,5      без файла - бот запомнит страницы и попросит прислать PDF.
// Страницы - "5", "1-3", "1-3,5,8-9"; пробелы вокруг запятых и тире допустимы.

const RANGES = /^\d{1,4}(\s*-\s*\d{1,4})?(\s*,\s*\d{1,4}(\s*-\s*\d{1,4})?)*$/;

function parseExtractCommand(message, botUsername) {
  const raw = String(message?.text ?? message?.caption ?? '').trim();
  const match = /^\/(extract|extractpages)(?:@([a-z0-9_]+))?(?=\s|$)([\s\S]*)$/i.exec(raw);
  if (!match) return null;
  if (match[2] && botUsername && match[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  const args = match[3].trim().replace(/\s+/g, ' ');
  return { args, ranges: RANGES.test(args) ? args.replace(/\s+/g, '') : null };
}

const isPdf = (file) => file && file.kind === 'document' && /\.pdf$/i.test(file.fileName || '');

function registerPdfCommands(bot) {
  bot.use(async (ctx, next) => {
    const parsed = ctx.message ? parseExtractCommand(ctx.message, ctx.botInfo?.username) : null;
    if (!parsed) return next();

    if (!isAdminCtx(ctx) && !isSectionEnabled('documents')) { await ctx.reply('🚫 Раздел временно отключён администратором'); return undefined; }
    if (!parsed.ranges) {
      await ctx.reply('📑 Укажите страницы после команды, например:\n/extract 3 - одна страница\n/extract 1-3 - диапазон\n/extract 1-3,5,8-9 - несколько\n\nPDF можно прикрепить к команде (в подписи), ответить командой на PDF или прислать его следом.');
      return undefined;
    }

    // Ожидание с готовыми страницами: файл попадёт в extractPages.handleFileInput, который спрашивать ничего не будет.
    setAwaitingInput(ctx, 'extractPages', 'awaitFile', { ranges: parsed.ranges });
    const file = describeMessageFile(ctx.message) || describeMessageFile(ctx.message.reply_to_message);
    if (file) {
      if (!isPdf(file)) { clearAwaitingInput(ctx); await ctx.reply('⚠️ Нужен PDF-файл.'); return undefined; }
      const { handleIncomingFile } = require('../handlers/documentInputRouter'); // ленивый require: роутер сам зависит от команд
      await handleIncomingFile(ctx, { ...file, caption: undefined });
      return undefined;
    }
    await ctx.reply(`📑 Страницы: ${parsed.ranges}. Теперь пришлите PDF.`);
    return undefined;
  });
}

module.exports = { registerPdfCommands, parseExtractCommand };
