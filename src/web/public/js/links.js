import { state } from './state.js';
import { openTelegramLink, openLink } from './tg.js';
import { toast } from './ui.js';

/** Открывает чат с ботом; payload попадёт в /start (например t_<toolId> - открыть инструмент в чате). */
export function deepLink(payload = '') {
  const bot = state.config?.bot || 'toolkit_tgbot';
  openTelegramLink(`https://t.me/${bot}${payload ? `?start=${encodeURIComponent(payload)}` : ''}`);
}

export function openExternal(url) {
  if (!url) return toast('Ссылка пока не задана');
  return openLink(url);
}
