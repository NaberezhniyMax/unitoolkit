const { Markup } = require('telegraf');
const { MANAGEABLE_SECTIONS, isSectionEnabled, disabledToolIdSet } = require('../../utils/toolAvailability');
const { toolsBySection } = require('../../web/catalog');
const { CONTENT_DEFS, CONTENT_KEYS, getList } = require('../../utils/contentStore');
const { getErrorsCount, STATUS_NEW: ERROR_NEW } = require('../../utils/errorLogStore');
const { getFeedbackCount, STATUS_NEW: FEEDBACK_NEW } = require('../../utils/feedbackStore');
const { pendingCount: pendingPayments } = require('../../utils/paymentStore');

function withBadge(label, count) {
  return count > 0 ? `${label} (${count})` : label;
}

function getAdminMenuKeyboard() {
  // В скобках - сколько записей требуют внимания (необработанные ошибки, отзывы без ответа, заявки на банку).
  return Markup.inlineKeyboard([
    [Markup.button.callback('👥 Пользователи', 'admin:users')],
    [Markup.button.callback(withBadge('🧾 Журнал ошибок', getErrorsCount({ status: ERROR_NEW })), 'admin:errors')],
    [Markup.button.callback('🎛 Доступность разделов', 'admin:availability')],
    [Markup.button.callback(withBadge('📬 Отзывы', getFeedbackCount(FEEDBACK_NEW)), 'admin:feedback')],
    [Markup.button.callback(withBadge('💳 Оплаты', pendingPayments()), 'admin:payments')],
    [Markup.button.callback('📢 Рассылка', 'admin:broadcast')],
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
  const off = disabledToolIdSet();
  const tools = toolsBySection();
  const rows = MANAGEABLE_SECTIONS.map((section) => {
    const disabledHere = (tools[section.id] || []).filter((t) => off.has(t.id)).length;
    return [
      Markup.button.callback(
        `${isSectionEnabled(section.id) ? '✅' : '⛔'} ${section.label}`,
        `admin:availability:toggle:${section.id}`,
      ),
      Markup.button.callback(`⚙${disabledHere ? ` (${disabledHere}⛔)` : ''}`, `admin:avail:sec:${section.id}`),
    ];
  });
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
