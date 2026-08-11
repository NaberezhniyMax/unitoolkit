const { Markup } = require('telegraf');
const { MANAGEABLE_SECTIONS, isSectionEnabled } = require('../../utils/toolAvailability');
const { CONTENT_DEFS, CONTENT_KEYS, getList } = require('../../utils/contentStore');

function getAdminMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('👥 Пользователи', 'admin:users')],
    [Markup.button.callback('🧾 Error Logs', 'admin:errors')],
    [Markup.button.callback('🎛 Доступность разделов', 'admin:availability')],
    [Markup.button.callback('📬 Feedback', 'admin:feedback')],
    [Markup.button.callback('📢 Broadcast', 'admin:broadcast')],
    [Markup.button.callback('📚 Контент игр', 'admin:content')],
    [Markup.button.callback('⬅ Назад', 'main:settings')],
  ]);
}

function getContentMenuKeyboard() {
  const rows = CONTENT_KEYS.map((key) => [
    Markup.button.callback(`${CONTENT_DEFS[key].label} (${getList(key).length})`, `admin:content:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'settings:admin_panel')]);
  return Markup.inlineKeyboard(rows);
}

function getContentTypeKeyboard(key) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📄 Показать список', `admin:content:${key}:list`)],
    [Markup.button.callback('➕ Добавить', `admin:content:${key}:add`)],
    [Markup.button.callback('➖ Удалить по номеру', `admin:content:${key}:remove`)],
    [Markup.button.callback('⬅ Назад', 'admin:content')],
  ]);
}

function getContentBackKeyboard(key) {
  return Markup.inlineKeyboard([[Markup.button.callback('⬅ Назад', `admin:content:${key}`)]]);
}

function getAdminBackKeyboard() {
  return Markup.inlineKeyboard([[Markup.button.callback('⬅ Назад', 'settings:admin_panel')]]);
}

function getAvailabilityKeyboard() {
  const rows = MANAGEABLE_SECTIONS.map((section) => [
    Markup.button.callback(
      `${isSectionEnabled(section.id) ? '✅' : '⛔'} ${section.label}`,
      `admin:availability:toggle:${section.id}`,
    ),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'settings:admin_panel')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = {
  getAdminMenuKeyboard,
  getAdminBackKeyboard,
  getAvailabilityKeyboard,
  getContentMenuKeyboard,
  getContentTypeKeyboard,
  getContentBackKeyboard,
};
