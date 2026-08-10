const httpTester = require('./httpTester');
const ping = require('./ping');
const dnsLookup = require('./dnsLookup');
const sslChecker = require('./sslChecker');
const headersViewer = require('./headersViewer');
const websiteMonitor = require('./websiteMonitor');
const geoip = require('./geoip');
const traceroute = require('./traceroute');
const portScanner = require('./portScanner');
const ipLookup = require('./ipLookup');
const whois = require('./whois');
const urlAnalyser = require('./urlAnalyser');
const urlShortener = require('./urlShortener');
const cookieParser = require('./cookieParser');

// Ключи должны совпадать с TOOL_NAME внутри каждого модуля —
// именно по этому ключу textInputRouter/documentInputRouter находят нужный обработчик.
module.exports = {
  httpTester,
  ping,
  dnsLookup,
  sslChecker,
  headersViewer,
  websiteMonitor,
  geoip,
  traceroute,
  portScanner,
  ipLookup,
  whois,
  urlAnalyser,
  urlShortener,
  cookieParser,
};
