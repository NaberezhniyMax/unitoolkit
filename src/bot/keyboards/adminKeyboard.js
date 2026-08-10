const { Markup } = require('telegraf');
const { MANAGEABLE_SECTIONS, isSectionEnabled } = require('../../utils/toolAvailability');

function getAdminMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('👥 Пользователи', 'admin:users')],
    [Markup.button.callback('🧾 Error Logs', 'admin:errors')],
    [Markup.button.callback('🎛 Доступность разделов', 'admin:availability')],
    [Markup.button.callback('📬 Feedback', 'admin:feedback')],
    [Markup.button.callback('📢 Broadcast', 'admin:broadcast')],
    [Markup.button.callback('⬅ Назад', 'main:settings')],
  ]);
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

module.exports = { getAdminMenuKeyboard, getAdminBackKeyboard, getAvailabilityKeyboard };
