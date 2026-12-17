const { Markup } = require('telegraf');
const { getDb } = require('../utils/db');
const { describeMessageFile } = require('../utils/incomingFile');
const { findAction } = require('../utils/actionRegistry');
const { isAdminCtx } = require('../utils/admins');
const { loadCatalog, isToolEnabled } = require('./catalog');
const { botActionFor } = require('./toolRunners');

// Связка бота и Mini App в обе стороны:
//   бот -> приложение: кнопка меню, /app, кнопка в главном меню (web_app), ссылки ?tool=<id>;
//   приложение -> бот: deep link t_<toolId> открывает нужный инструмент прямо в чате;
//   чат -> приложение: файлы, присланные боту, появляются в приложении ("Последние файлы из чата").

const MAX_CHAT_FILES_PER_USER = 8;
const MAX_TELEGRAM_DOWNLOAD = 20 * 1024 * 1024;

function webAppUrl(toolId) {
  const base = String(process.env.WEBAPP_URL || '').replace(/\/+$/, '');
  if (!/^https:\/\//i.test(base)) return null; // Telegram принимает для Mini App только HTTPS
  return `${base}/app/${toolId ? `?tool=${encodeURIComponent(toolId)}` : ''}`;
}

/** Ссылка на Mini App сразу в комнате: ?room=durak_КОД / ttt_КОД / bs_КОД (читает main.js). */
function webAppRoomUrl(payload) {
  const base = String(process.env.WEBAPP_URL || '').replace(/\/+$/, '');
  if (!/^https:\/\//i.test(base)) return null;
  return `${base}/app/?room=${encodeURIComponent(payload)}`;
}

/** Ссылка на Mini App сразу на экране игры: ?game=poker (читает main.js). */
function webAppGameUrl(game) {
  const base = String(process.env.WEBAPP_URL || '').replace(/\/+$/, '');
  if (!/^https:\/\//i.test(base)) return null;
  return `${base}/app/?game=${encodeURIComponent(game)}`;
}

function isMiniAppEnabled() {
  return Boolean(webAppUrl());
}

/** Строка для inline-клавиатуры с кнопкой открытия Mini App (или null, если он не настроен). */
function webAppButtonRow(toolId) {
  const url = webAppUrl(toolId);
  return url ? [Markup.button.webApp('📱 Открыть приложение', url)] : null;
}

/** Запоминает файлы, присланные боту: приложение предлагает их без повторной загрузки. */
function chatFilesMiddleware() {
  return async (ctx, next) => {
    try {
      if (ctx.chat?.type === 'private' && ctx.from?.id && ctx.message) {
        const file = describeMessageFile(ctx.message);
        if (file && file.fileId && (!file.fileSize || file.fileSize <= MAX_TELEGRAM_DOWNLOAD)) {
          const db = getDb();
          db.prepare('INSERT INTO chat_files (user_id, file_id, file_name, file_size, mime_type, section, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(ctx.from.id, file.fileId, String(file.fileName || 'file').slice(0, 200), file.fileSize || 0, file.mimeType || null, file.sectionKey || null, Date.now());
          db.prepare(`DELETE FROM chat_files WHERE user_id = ? AND id NOT IN
            (SELECT id FROM chat_files WHERE user_id = ? ORDER BY saved_at DESC LIMIT ?)`).run(ctx.from.id, ctx.from.id, MAX_CHAT_FILES_PER_USER);
        }
      }
    } catch (err) {
      console.error('chat files record error:', err.message);
    }
    return next();
  };
}

/**
 * Открывает инструмент в чате по deep link t_<toolId>: "нажимает" ту же кнопку, что и в меню,
 * но вместо правки сообщения шлёт новое (у /start нет сообщения, которое можно править).
 * @returns {Promise<boolean>} true, если инструмент найден и открыт
 */
async function openToolInChat(ctx, toolId) {
  const tool = loadCatalog().byId.get(toolId);
  const action = tool && botActionFor(tool.id);
  if (!tool || !action) return false;

  if (!isAdminCtx(ctx) && !isToolEnabled(tool)) {
    await ctx.reply('🚫 закрыто на техническую доработку');
    return true;
  }

  const found = findAction(action);
  if (!found) return false;

  const proxy = Object.create(ctx);
  proxy.callbackQuery = { data: action, message: ctx.message };
  proxy.match = found.match;
  proxy.editMessageText = (text, extra) => ctx.reply(text, extra);
  proxy.answerCbQuery = async () => true;
  proxy.deleteMessage = async () => true;

  for (const handler of found.handlers) {
    // eslint-disable-next-line no-await-in-loop
    await handler(proxy, async () => {});
  }
  return true;
}

function registerMiniAppCommands(bot) {
  bot.command('app', async (ctx) => {
    const row = webAppButtonRow();
    await ctx.reply('📱 Toolkit в приложении: удобный каталог инструментов, задачи и профиль.', Markup.inlineKeyboard([row]));
  });
}

module.exports = {
  webAppGameUrl, webAppRoomUrl, webAppUrl, isMiniAppEnabled, webAppButtonRow, chatFilesMiddleware, openToolInChat, registerMiniAppCommands };
