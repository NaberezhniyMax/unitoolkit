const { Markup } = require('telegraf');

const NETWORK_ITEMS = [
  ['🧪 HTTP-запрос', 'httpTester'],
  ['📶 Ping (доступность хоста)', 'ping'],
  ['🔎 DNS-записи', 'dnsLookup'],
  ['🔐 Проверка SSL-сертификата', 'sslChecker'],
  ['📋 HTTP-заголовки', 'headersViewer'],
  ['📡 Мониторинг сайта', 'websiteMonitor'],
  ['🛰 Трассировка маршрута', 'traceroute'],
  ['🔌 Сканер портов', 'portScanner'],
  ['🌍 Геолокация по IP', 'geoip'],
  ['🌎 Информация об IP', 'ipLookup'],
  ['🌐 Whois (владелец домена)', 'whois'],
  ['🔗 Анализ ссылки', 'urlAnalyser'],
  ['✂️ Сократить ссылку', 'urlShortener'],
  ['🍪 Разбор cookie', 'cookieParser'],
];

function getNetworkMenuKeyboard() {
  const rows = NETWORK_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `network:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { NETWORK_ITEMS, getNetworkMenuKeyboard };
