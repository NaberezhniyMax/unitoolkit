const { Markup } = require('telegraf');
const { MAIN_MENU_ITEMS } = require('./mainMenuKeyboard');

const SETTINGS_ITEMS = [
  { label: '👤 Профиль', action: 'profile' },
  { label: '🧹 Автоудаление сообщений', action: 'auto_delete' },
  { label: '👁 Отображение', action: 'display' },
  { label: '📖 Справка', action: 'help' },
  { label: '📝 Блог разработки', url: 'https://telegra.ph/DevBlog-08-11' },
   { label: '📝 Список изменений', url: 'https://telegra.ph/Changelog-08-15-12' },
  { label: '📜 Условия использования (Ru/En)', url: 'https://telegra.ph/Terms-of-Service-Toolkit-08-11' },
  { label: '🔒 Политика конфиденциальности (Ru/En)', url: 'https://telegra.ph/Privacy-Policy-Toolkit-08-11' },
  { label: '💬 Обратная связь', action: 'feedback' },
];

function getSettingsMenuKeyboard(isAdmin = false) {
  const rows = SETTINGS_ITEMS.map((item) => [
    item.url ? Markup.button.url(item.label, item.url) : Markup.button.callback(item.label, `settings:${item.action}`),
  ]);

  if (isAdmin) {
    rows.push([Markup.button.callback('🛠 Панель администратора', 'settings:admin_panel')]);
  }

  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);

  return Markup.inlineKeyboard(rows);
}

function getSettingsBackKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅ Назад', 'main:settings')],
  ]);
}

function getAutoDeleteKeyboard(autoDeleteSettings) {
  const targets = autoDeleteSettings.targets;
  const enabledLabel = autoDeleteSettings.enabled ? '✅ Автоудаление: включено' : '⬜ Автоудаление: выключено';
  const delayOptions = [5, 15, 30, 60];
  const targetRows = [
    ['errors', 'Ошибки'],
    ['warnings', 'Предупреждения'],
    ['success', 'Успешные ответы'],
    ['info', 'Информация'],
  ].map(([key, label]) => [
    Markup.button.callback(
      `${targets[key] ? '✅' : '⬜'} ${label}`,
      `settings:auto_delete:target:${key}`
    ),
  ]);

  return Markup.inlineKeyboard([
    [Markup.button.callback(enabledLabel, 'settings:auto_delete:toggle')],
    ...delayOptions.map((seconds) => [
      Markup.button.callback(
        `${autoDeleteSettings.delaySeconds === seconds ? '✅' : '⏱'} ${seconds} сек.`,
        `settings:auto_delete:delay:${seconds}`
      ),
    ]),
    ...targetRows,
    [Markup.button.callback('⬅ Назад', 'main:settings')],
  ]);
}

function getDisplaySettingsKeyboard(hiddenItemIds = []) {
  const hidden = new Set(hiddenItemIds);
  const rows = MAIN_MENU_ITEMS
    .filter((item) => item.configurable)
    .map((item) => [
      Markup.button.callback(
        `${hidden.has(item.id) ? '⬜' : '✅'} ${item.label}`,
        `settings:display:toggle:${item.id}`
      ),
    ]);

  rows.push([Markup.button.callback('⬅ Назад', 'main:settings')]);

  return Markup.inlineKeyboard(rows);
}

module.exports = {
  SETTINGS_ITEMS,
  getSettingsMenuKeyboard,
  getSettingsBackKeyboard,
  getAutoDeleteKeyboard,
  getDisplaySettingsKeyboard,
};
