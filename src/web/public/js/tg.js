/* Тонкая обёртка над Telegram WebApp API: работает и вне Telegram (браузер, демо). */
const webApp = window.Telegram && window.Telegram.WebApp;

export const tg = webApp || null;
export const inTelegram = Boolean(webApp && webApp.initData);
export const initData = webApp?.initData || '';
export const startParam = webApp?.initDataUnsafe?.start_param || '';

export function ready() {
  if (!inTelegram) return;
  webApp.ready();
  webApp.expand();
  try { webApp.disableVerticalSwipes?.(); } catch (e) { /* старые версии */ }
}

export function haptic(kind = 'light') {
  try {
    const h = webApp?.HapticFeedback;
    if (!h) return;
    if (['success', 'error', 'warning'].includes(kind)) h.notificationOccurred(kind);
    else h.impactOccurred(kind);
  } catch (e) { /* без вибрации */ }
}

export function openLink(url) {
  if (!url) return false;
  if (inTelegram) webApp.openLink(url);
  else window.open(url, '_blank', 'noopener');
  return true;
}

/** Окно оплаты Telegram (Stars). callback получает 'paid' | 'cancelled' | 'failed' | 'pending'. Вне Telegram оплата недоступна. */
export function openInvoice(url, callback) {
  if (!webApp || typeof webApp.openInvoice !== 'function') return false;
  webApp.openInvoice(url, callback);
  return true;
}

export function openTelegramLink(url) {
  if (inTelegram) webApp.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener');
}

/** Скачивание файла по подписанной ссылке: нативно в Telegram 8.0+, иначе обычной ссылкой. */
export function downloadFile(relativeUrl, fileName) {
  const absolute = new URL(relativeUrl, window.location.origin).href;
  if (inTelegram && typeof webApp.downloadFile === 'function' && webApp.isVersionAtLeast?.('8.0')) {
    webApp.downloadFile({ url: absolute, file_name: fileName });
    return;
  }
  if (inTelegram) {
    webApp.openLink(absolute); // внешний браузер сам скачает файл
    return;
  }
  const a = document.createElement('a');
  a.href = absolute;
  a.download = fileName || '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function confirmDialog(message) {
  return new Promise((resolve) => {
    if (inTelegram && typeof webApp.showConfirm === 'function') webApp.showConfirm(message, (ok) => resolve(Boolean(ok)));
    else resolve(window.confirm(message));
  });
}

export function theme() {
  return webApp?.colorScheme === 'light' ? 'light' : 'dark';
}
