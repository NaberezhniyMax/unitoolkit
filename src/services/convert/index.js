const fs = require('fs/promises');
const path = require('path');
const { ProviderError } = require('./errors');
const { getDb } = require('../../utils/db');

// Цепочка конвертации: облачные провайдеры по порядку -> (если все недоступны) обработка на собственном сервере.
//   CONVERT_PROVIDERS            порядок провайдеров (по умолчанию cloudconvert,ilovepdf); пусто или none - облако выключено
//   CONVERT_CLOUD_OPS            какие операции можно отдавать в облако (по умолчанию wordToPdf,pdfToWord,compressPdf,toMarkdown,extractPages)
//   CONVERT_CLOUD_MAX_MB         файлы больше этого размера обрабатываются локально (по умолчанию 50)
//   CONVERT_TIMEOUT_SEC          сколько ждать одного провайдера (по умолчанию 180)
//   CONVERT_EXHAUSTED_COOLDOWN_MIN  на сколько минут отключать провайдера после исчерпания лимита (по умолчанию 360)
//   CONVERT_TEMP_COOLDOWN_SEC       пауза после временной ошибки (по умолчанию 120)
const PROVIDERS = {
  cloudconvert: require('./providers/cloudconvert'),
  ilovepdf: require('./providers/ilovepdf'),
};

const OUT_EXT = { wordToPdf: 'pdf', pdfToWord: 'docx', compressPdf: 'pdf', toMarkdown: 'md', extractPages: 'pdf' };
const DEFAULT_OPS = Object.keys(OUT_EXT).join(',');
const STATS_KEY = 'convertStats';

const intEnv = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const list = (value) => String(value || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);

function providerOrder() {
  const raw = process.env.CONVERT_PROVIDERS === undefined ? 'cloudconvert,ilovepdf' : process.env.CONVERT_PROVIDERS;
  return list(raw).map((name) => name.toLowerCase()).filter((name) => PROVIDERS[name]);
}

const cloudOps = () => new Set(list(process.env.CONVERT_CLOUD_OPS || DEFAULT_OPS));

/* ---------------------------------------------------------- состояние */

const cooldowns = new Map(); // имя -> { until, kind, reason }
const lastErrors = new Map(); // имя -> { at, kind, message }

function readStats() {
  try {
    const row = getDb().prepare('SELECT value FROM kv WHERE key = ?').get(STATS_KEY);
    return row ? JSON.parse(row.value) : {};
  } catch (err) {
    return {};
  }
}

function bump(name, field) {
  try {
    const stats = readStats();
    stats[name] = { ok: 0, failed: 0, exhausted: 0, local: 0, ...(stats[name] || {}) };
    stats[name][field] += 1;
    getDb().prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(STATS_KEY, JSON.stringify(stats));
  } catch (err) { /* статистика не должна ломать конвертацию */ }
}

function coolDown(name, err, now = Date.now()) {
  const minutes = { exhausted: intEnv('CONVERT_EXHAUSTED_COOLDOWN_MIN', 360), auth: 60 };
  const ms = err.kind in minutes ? minutes[err.kind] * 60 * 1000 : intEnv('CONVERT_TEMP_COOLDOWN_SEC', 120) * 1000;
  cooldowns.set(name, { until: now + ms, kind: err.kind, reason: err.message });
}

function activeCooldown(name, now = Date.now()) {
  const entry = cooldowns.get(name);
  if (!entry) return null;
  if (entry.until <= now) { cooldowns.delete(name); return null; }
  return entry;
}

/* ------------------------------------------------------------ цепочка */

/**
 * @param {'wordToPdf'|'pdfToWord'|'compressPdf'|'toMarkdown'|'extractPages'} op
 * @param {{ inputPath: string, fileName: string, outDir: string,
 *   local: () => Promise<string>,                       // обработка на своём сервере (последняя инстанция)
 *   ranges?: string,                                     // для extractPages: "1-3,5" (страницы в порядке файла)
 *   accept?: (outPath: string) => Promise<boolean> }} job  // необязательная проверка результата облака
 * @returns {Promise<{ path: string, via: string }>} путь к результату и кто его сделал
 */
async function convertWithFallback(op, job) {
  const ext = path.extname(job.fileName).slice(1).toLowerCase();
  const outExt = OUT_EXT[op];
  const size = (await fs.stat(job.inputPath)).size;
  const tooBig = size > intEnv('CONVERT_CLOUD_MAX_MB', 50) * 1024 * 1024;

  const candidates = !tooBig && cloudOps().has(op)
    ? providerOrder().map((name) => PROVIDERS[name]).filter((p) => p.isConfigured() && p.supports(op, ext))
    : [];

  for (const provider of candidates) {
    if (activeCooldown(provider.NAME)) continue; // eslint-disable-line no-continue
    try {
      // eslint-disable-next-line no-await-in-loop
      const outPath = await provider.run(op, { ...job, outExt, timeoutMs: intEnv('CONVERT_TIMEOUT_SEC', 180) * 1000 });
      // eslint-disable-next-line no-await-in-loop
      if (job.accept && !(await job.accept(outPath))) {
        bump(provider.NAME, 'failed');
        continue; // eslint-disable-line no-continue
      }
      bump(provider.NAME, 'ok');
      return { path: outPath, via: provider.NAME };
    } catch (err) {
      const failure = err instanceof ProviderError ? err : new ProviderError(err.message || String(err), 'temporary');
      lastErrors.set(provider.NAME, { at: Date.now(), kind: failure.kind, message: failure.message.slice(0, 300) });
      bump(provider.NAME, failure.kind === 'exhausted' ? 'exhausted' : 'failed');
      if (failure.kind !== 'rejected') coolDown(provider.NAME, failure);
      if (failure.kind === 'auth') console.error(`⚠️ ${provider.NAME}: ключ не принят (${failure.message}). Проверьте .env.`);
      else console.warn(`ℹ️ ${provider.NAME} (${op}): ${failure.kind} - ${failure.message}. Переключаюсь на следующий вариант.`);
    }
  }

  bump('local', 'local');
  return { path: await job.local(), via: 'local' };
}

/** Для админ-панели: кто настроен, кто сейчас на паузе и почему. */
function providersStatus() {
  const stats = readStats();
  const order = providerOrder();
  const ops = cloudOps();
  return Object.keys(PROVIDERS).map((name) => {
    const cooldown = activeCooldown(name);
    return {
      name,
      configured: PROVIDERS[name].isConfigured(),
      position: order.includes(name) ? order.indexOf(name) + 1 : null,
      cooldownUntil: cooldown?.until || null,
      cooldownKind: cooldown?.kind || null,
      lastError: lastErrors.get(name) || null,
      stats: stats[name] || { ok: 0, failed: 0, exhausted: 0, local: 0 },
      ops: Object.keys(OUT_EXT).filter((op) => ops.has(op)),
    };
  }).concat([{ name: 'local', configured: true, position: null, cooldownUntil: null, cooldownKind: null, lastError: null, stats: stats.local || { ok: 0, failed: 0, exhausted: 0, local: 0 }, ops: [] }]);
}

function resetCooldowns() {
  cooldowns.clear();
}

module.exports = { convertWithFallback, providersStatus, resetCooldowns, OUT_EXT };
