const crypto = require('crypto');
const { getDb } = require('../utils/db');

// VirusTotal API v3: проверка ссылок и Code Insight (описание дизассемблированного/декомпилированного кода).
// Ключ - VIRUSTOTAL_API_KEY в .env. Без ключа функции недоступны (isConfigured() === false), остальное работает как раньше.
// Бесплатный ключ: ~4 запроса в минуту и 500 в сутки, а Code Insight - всего 50 запросов в сутки на ключ,
// поэтому для него здесь есть свой суточный счётчик (общий и на пользователя).
const BASE = 'https://www.virustotal.com/api/v3';
const REPORT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const POLL_MS = 3000;
const POLL_MAX_MS = 24 * 1000;

class VtError extends Error {}

const isConfigured = () => Boolean(process.env.VIRUSTOTAL_API_KEY);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function vt(path, { method = 'GET', json, form, timeoutMs = 20000 } = {}) {
  if (!isConfigured()) throw new VtError('VirusTotal не настроен (нет VIRUSTOTAL_API_KEY).');
  const headers = { accept: 'application/json', 'x-apikey': process.env.VIRUSTOTAL_API_KEY };
  let body;
  if (json) { headers['content-type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }

  let response;
  try {
    response = await fetch(`${BASE}${path}`, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new VtError(err.name === 'TimeoutError' ? 'VirusTotal отвечает слишком долго.' : 'Не удалось подключиться к VirusTotal.');
  }
  if (response.status === 404) return { notFound: true };
  if (response.status === 429) throw new VtError('Лимит запросов VirusTotal исчерпан. Попробуйте позже.');
  if (response.status === 401 || response.status === 403) throw new VtError('VirusTotal отклонил ключ API. Сообщите администратору.');
  if (!response.ok) throw new VtError(`VirusTotal вернул ошибку HTTP ${response.status}.`);
  try { return await response.json(); } catch (err) { throw new VtError('VirusTotal вернул некорректный ответ.'); }
}

const urlId = (url) => Buffer.from(url).toString('base64url');

function summarize(attrs, id, fallbackUrl) {
  const stats = attrs.last_analysis_stats || attrs.stats || {};
  const results = attrs.last_analysis_results || attrs.results || {};
  const flagged = Object.values(results)
    .filter((r) => r && ['malicious', 'suspicious'].includes(r.category))
    .map((r) => ({ engine: String(r.engine_name || ''), category: r.category, result: String(r.result || '') }))
    .slice(0, 6);
  const sha = /^[a-f0-9]{64}$/.test(String(id)) ? id : crypto.createHash('sha256').update(fallbackUrl).digest('hex');
  return {
    stats: {
      malicious: Number(stats.malicious) || 0,
      suspicious: Number(stats.suspicious) || 0,
      harmless: Number(stats.harmless) || 0,
      undetected: Number(stats.undetected) || 0,
      timeout: Number(stats.timeout) || 0,
    },
    flagged,
    reputation: Number.isFinite(attrs.reputation) ? attrs.reputation : null,
    analyzedAt: attrs.last_analysis_date ? attrs.last_analysis_date * 1000 : (attrs.date ? attrs.date * 1000 : Date.now()),
    link: `https://www.virustotal.com/gui/url/${sha}`,
  };
}

/** Результат проверки ссылки: свежий отчёт, если он есть, иначе отправляем ссылку на анализ и ждём (до ~24 с). */
async function scanUrl(url) {
  const known = await vt(`/urls/${urlId(url)}`);
  if (!known.notFound) {
    const attrs = known.data?.attributes || {};
    const fresh = attrs.last_analysis_date && Date.now() - attrs.last_analysis_date * 1000 < REPORT_MAX_AGE_MS;
    if (fresh) return summarize(attrs, known.data.id, url);
  }

  const submitted = await vt('/urls', { method: 'POST', form: { url } });
  const analysisId = submitted.data?.id;
  if (!analysisId) throw new VtError('VirusTotal не принял ссылку.');

  const deadline = Date.now() + POLL_MAX_MS;
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await sleep(POLL_MS);
    // eslint-disable-next-line no-await-in-loop
    const analysis = await vt(`/analyses/${analysisId}`);
    const attrs = analysis.data?.attributes;
    if (attrs?.status === 'completed') return summarize(attrs, null, url);
  }
  // Анализ ещё идёт: отдаём ссылку на отчёт, результат появится там.
  return { pending: true, link: `https://www.virustotal.com/gui/url/${crypto.createHash('sha256').update(url).digest('hex')}` };
}

/* ------------------------------------------------------------------ Code Insight */

const CODE_MAX_CHARS = 20000;
const CODE_DAILY_TOTAL = () => Math.max(1, Number.parseInt(process.env.VIRUSTOTAL_CODEINSIGHT_DAILY, 10) || 40); // запас от лимита ключа (50)
const CODE_DAILY_PER_USER = () => Math.max(1, Number.parseInt(process.env.VIRUSTOTAL_CODEINSIGHT_PER_USER, 10) || 5);

/** Суточный счётчик в таблице kv: { total, users: { id: n } }. Лимит проверяется и занимается одним шагом. */
function takeCodeQuota(userId) {
  const db = getDb();
  const key = `vt:codeinsight:${new Date().toISOString().slice(0, 10)}`;
  return db.transaction(() => {
    const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key);
    const state = row ? JSON.parse(row.value) : { total: 0, users: {} };
    const mine = state.users[userId] || 0;
    if (state.total >= CODE_DAILY_TOTAL()) throw new VtError('Дневной лимит анализа кода на сервере исчерпан. Попробуйте завтра.');
    if (mine >= CODE_DAILY_PER_USER()) throw new VtError(`Можно не больше ${CODE_DAILY_PER_USER()} анализов кода в сутки. Попробуйте завтра.`);
    state.total += 1;
    state.users[userId] = mine + 1;
    db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(state));
    return { left: CODE_DAILY_PER_USER() - state.users[userId] };
  })();
}

function releaseCodeQuota(userId) {
  try {
    const db = getDb();
    const key = `vt:codeinsight:${new Date().toISOString().slice(0, 10)}`;
    const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key);
    if (!row) return;
    const state = JSON.parse(row.value);
    state.total = Math.max(0, state.total - 1);
    state.users[userId] = Math.max(0, (state.users[userId] || 0) - 1);
    db.prepare('UPDATE kv SET value = ? WHERE key = ?').run(JSON.stringify(state), key);
  } catch (err) { /* счётчик не критичен */ }
}

/**
 * @param {string} code - исходный текст кода (кодируется в Base64 здесь)
 * @param {'decompiled'|'disassembled'} codeType
 * @returns {Promise<{ text: string, left: number }>} описание функциональности (уже декодированное)
 */
async function analyseCode(userId, code, codeType = 'decompiled') {
  const text = String(code || '').trim();
  if (!text) throw new VtError('Пришлите код для анализа.');
  if (text.length > CODE_MAX_CHARS) throw new VtError(`Код слишком длинный: не больше ${CODE_MAX_CHARS} символов.`);
  const type = codeType === 'disassembled' ? 'disassembled' : 'decompiled';

  const quota = takeCodeQuota(userId);
  try {
    const res = await vt('/codeinsights/analyse-binary', {
      method: 'POST',
      json: { data: { code: Buffer.from(text, 'utf8').toString('base64'), code_type: type } },
      timeoutMs: 60000,
    });
    if (res.notFound || typeof res.data !== 'string') throw new VtError('VirusTotal вернул пустой ответ.');
    const out = Buffer.from(res.data, 'base64').toString('utf8').trim();
    if (!out) throw new VtError('VirusTotal вернул пустое описание.');
    return { text: out, left: quota.left };
  } catch (err) {
    releaseCodeQuota(userId); // неудавшийся запрос не съедает суточный лимит пользователя
    throw err;
  }
}

module.exports = { isConfigured, scanUrl, analyseCode, VtError, CODE_MAX_CHARS };
