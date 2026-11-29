/* Общее состояние приложения (один объект, модули меняют его поля). */
export const state = {
  demo: false,
  catalog: null, // { categories, tools, byId }
  config: null, // ответ /api/config
  me: null, // ответ /api/me
  tasks: [],
  chatFiles: [],
  tab: 'home',
  stack: [], // экраны поверх вкладок: { title, render }
  toolFiles: [], // выбранные файлы текущего инструмента
  startTool: null,
};

export const byId = (id) => state.catalog.byId.get(id);
export const isAdmin = () => Boolean(state.me?.isAdmin);

/** Premium: оплаченная подписка, выданная вручную роль или администратор. */
export const isPremium = () => Boolean(state.me?.premium?.active) || state.me?.role === 'admin';

/** Сколько файлов можно приложить к одной задаче и сколько минут хранится результат - для ТЕКУЩЕГО пользователя. */
export const filesLimit = () => state.me?.limits?.maxFiles || state.config?.maxFilesPerTask || 10;
export const storageMin = () => state.me?.limits?.storageMinutes || state.config?.storageMinutes || 15;

/** Лимит размера файла для ТЕКУЩЕГО пользователя (с учётом Premium) в МБ. */
export const uploadLimitMb = () => state.me?.limits?.maxUploadMb || state.config?.maxUploadMb || 100;
