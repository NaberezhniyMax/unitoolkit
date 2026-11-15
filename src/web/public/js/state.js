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
