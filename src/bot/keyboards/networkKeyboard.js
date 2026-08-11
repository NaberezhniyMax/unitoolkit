const { Markup } = require('telegraf');

const NETWORK_ITEMS = [
  ['🧪 HTTP Tester', 'httpTester'],
  ['📶 Ping', 'ping'],
  ['🔎 DNS Lookup', 'dnsLookup'],
  ['🔐 SSL Checker', 'sslChecker'],
  ['📋 Headers Viewer', 'headersViewer'],
  ['📡 Website Monitor', 'websiteMonitor'],
  ['🛰 Traceroute', 'traceroute'],
  ['🔌 Port Scanner', 'portScanner'],
  ['🌍 GeoIP', 'geoip'],
  ['🌎 IP Lookup', 'ipLookup'],
  ['🌐 Whois', 'whois'],
  ['🔗 URL Analyser', 'urlAnalyser'],
  ['✂️ URL Shortener', 'urlShortener'],
  ['🍪 Cookie Parser', 'cookieParser'],
];

function getNetworkMenuKeyboard() {
  const rows = NETWORK_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `network:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { NETWORK_ITEMS, getNetworkMenuKeyboard };
