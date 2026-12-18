/* Тонкая обёртка над Telegram WebApp API: работает и вне Telegram (браузер, демо). */
const webApp = window.Telegram && window.Telegram.WebApp;

export const tg = webApp || null;
export const inTelegram = Boolean(webApp && webApp.initData);
export const initData = webApp?.initData || '';
export const startParam = webApp?.initDataUnsafe?.start_param || '';

/* Вход из обычного браузера: сессия, выданная сервером после Telegram Login Widget ("web.<...>"). В Telegram не используется. */
const WEB_TOKEN_KEY = 'unitoolkit_web_session';
const readWebToken = () => { try { return localStorage.getItem(WEB_TOKEN_KEY) || ''; } catch (err) { return ''; } };
export let webToken = inTelegram ? '' : readWebToken();

export function setWebToken(token) {
  webToken = token || '';
  try {
    if (webToken) localStorage.setItem(WEB_TOKEN_KEY, webToken);
    else localStorage.removeItem(WEB_TOKEN_KEY);
  } catch (err) { /* хранилище недоступно: сессия живёт до закрытия вкладки */ }
}

/** Что подписывает запросы: initData Mini App или веб-сессия браузера. */
export const authValue = () => initData || webToken;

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

/** Имя для окна загрузки Telegram: без символов, которые ломают сохранение (\ / : * ? " < > | и управляющие), не длиннее 100 знаков, с расширением. */
function safeDownloadName(name) {
  const clean = String(name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim() || 'file';
  if (clean.length <= 100) return clean;
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : '';
  return clean.slice(0, 100 - ext.length) + ext;
}

const absoluteUrl = (relativeUrl) => new URL(relativeUrl, window.location.origin).href;

/** Открыть ссылку на файл во внешнем браузере: он сам скачает файл (сервер отдаёт его как вложение). Запасной путь, если окно загрузки Telegram не сработало. */
export function openInBrowser(relativeUrl) {
  return openLink(absoluteUrl(relativeUrl));
}

/**
 * Скачивание файла по подписанной ссылке: окно загрузки Telegram 8.0+, иначе внешний браузер, вне Telegram - обычная ссылка.
 * @returns {Promise<'started'|'declined'|'browser'|'link'>}
 */
export function downloadFile(relativeUrl, fileName) {
  const absolute = absoluteUrl(relativeUrl);
  if (inTelegram && typeof webApp.downloadFile === 'function' && webApp.isVersionAtLeast?.('8.0')) {
    return new Promise((resolve) => {
      let answered = false;
      try {
        webApp.downloadFile({ url: absolute, file_name: safeDownloadName(fileName) }, (accepted) => {
          answered = true;
          resolve(accepted ? 'started' : 'declined');
        });
      } catch (err) {
        // клиент отверг параметры - не оставляем человека без файла
        webApp.openLink(absolute);
        resolve('browser');
        return;
      }
      // Старые сборки клиента не вызывают callback: через время считаем, что окно было показано.
      setTimeout(() => { if (!answered) resolve('started'); }, 60 * 1000);
    });
  }
  if (inTelegram) {
    webApp.openLink(absolute); // внешний браузер сам скачает файл
    return Promise.resolve('browser');
  }
  const a = document.createElement('a');
  a.href = absolute;
  a.download = fileName || '';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return Promise.resolve('link');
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
