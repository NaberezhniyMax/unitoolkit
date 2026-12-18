const { getDb } = require('./db');

// Лимиты, которые администратор может менять из админ-панели Mini App.
// Приоритет значения: переопределение из админки (таблица kv, ключ 'limits') > переменная в .env > значение по умолчанию.
// Сброс значения в админке (null) возвращает его к .env / умолчанию.
const KV_KEY = 'limits';

const DEFS = {
  maxUploadMb: { label: 'Макс. размер файла (МБ)', env: 'WEBAPP_MAX_UPLOAD_MB', def: 100, min: 1, max: 4096, group: 'upload' },
  premiumMaxUploadMb: { label: 'Макс. размер файла для Premium (МБ)', env: 'WEBAPP_PREMIUM_MAX_UPLOAD_MB', def: 500, min: 1, max: 4096, group: 'upload' },
  maxFilesPerTask: { label: 'Файлов в одной задаче', env: 'WEBAPP_MAX_FILES_PER_TASK', def: 10, min: 1, max: 50, group: 'upload' },
  premiumMaxFilesPerTask: { label: 'Файлов в одной задаче (Premium)', env: 'WEBAPP_PREMIUM_MAX_FILES_PER_TASK', def: 20, min: 1, max: 50, group: 'upload' },
  maxActivePerUser: { label: 'Одновременных задач на пользователя', env: 'WEBAPP_MAX_ACTIVE_PER_USER', def: 3, min: 1, max: 20, group: 'upload' },
  storageMinutes: { label: 'Хранение результатов (минут)', env: 'WEBAPP_STORAGE_MINUTES', def: 15, min: 1, max: 1440, group: 'upload' },
  premiumStorageMinutes: { label: 'Хранение результатов, Premium (минут)', env: 'WEBAPP_PREMIUM_STORAGE_MINUTES', def: 60, min: 1, max: 1440, group: 'upload' },
  fakechatMaxMessages: { label: 'Фейк-чат: сообщений в чате', env: 'FAKECHAT_MAX_MESSAGES', def: 50, min: 1, max: 500, group: 'fakechat' },
  premiumFakechatMaxMessages: { label: 'Фейк-чат: сообщений в чате (Premium)', env: 'FAKECHAT_PREMIUM_MAX_MESSAGES', def: 200, min: 1, max: 500, group: 'fakechat' },
  fakechatMaxText: { label: 'Фейк-чат: символов в сообщении', env: 'FAKECHAT_MAX_TEXT', def: 1000, min: 50, max: 4000, group: 'fakechat' },
  premiumFakechatMaxText: { label: 'Фейк-чат: символов в сообщении (Premium)', env: 'FAKECHAT_PREMIUM_MAX_TEXT', def: 4000, min: 50, max: 4000, group: 'fakechat' },
  fakechatMaxImageMb: { label: 'Фейк-чат: размер загружаемой картинки (МБ)', env: 'FAKECHAT_MAX_IMAGE_MB', def: 5, min: 1, max: 50, group: 'fakechat' },
  fakechatWallpapers: { label: 'Фейк-чат: своих обоев', env: 'FAKECHAT_WALLPAPERS', def: 3, min: 0, max: 50, group: 'fakechat' },
  premiumFakechatWallpapers: { label: 'Фейк-чат: своих обоев (Premium)', env: 'FAKECHAT_PREMIUM_WALLPAPERS', def: 10, min: 0, max: 50, group: 'fakechat' },
  fakechatRendersPerMinute: { label: 'Фейк-чат: картинок в минуту', env: 'FAKECHAT_RENDERS_PER_MINUTE', def: 6, min: 1, max: 120, group: 'fakechat' },
  premiumFakechatRendersPerMinute: { label: 'Фейк-чат: картинок в минуту (Premium)', env: 'FAKECHAT_PREMIUM_RENDERS_PER_MINUTE', def: 20, min: 1, max: 120, group: 'fakechat' },
  fakechatPrice: { label: 'Фейк-чат: цена генерации (монет)', env: 'FAKECHAT_PRICE', def: 5000, min: 0, max: 10000000, group: 'fakechat' },
  fakechatFreeTotal: { label: 'Фейк-чат: бесплатных генераций (один раз, обычные)', env: 'FAKECHAT_FREE_TOTAL', def: 1, min: 0, max: 100, group: 'fakechat' },
  premiumFakechatFreePerWeek: { label: 'Фейк-чат: бесплатных генераций в неделю (Premium)', env: 'FAKECHAT_PREMIUM_FREE_PER_WEEK', def: 3, min: 0, max: 100, group: 'fakechat' },
  premiumFakechatDiscountPct: { label: 'Фейк-чат: скидка Premium на цену (%)', env: 'FAKECHAT_PREMIUM_DISCOUNT_PCT', def: 80, min: 0, max: 100, group: 'fakechat' },
  accrualAmount: { label: 'Начисление баланса (обычные)', env: 'ACCRUAL_AMOUNT', def: 500, min: 0, max: 1000000, group: 'economy' },
  accrualIntervalHours: { label: 'Интервал начисления (часов, обычные)', env: 'ACCRUAL_INTERVAL_HOURS', def: 4, min: 1, max: 168, group: 'economy' },
  premiumAccrualAmount: { label: 'Начисление баланса (Premium)', env: 'PREMIUM_ACCRUAL_AMOUNT', def: 1000, min: 0, max: 1000000, group: 'economy' },
  premiumAccrualIntervalHours: { label: 'Интервал начисления (часов, Premium)', env: 'PREMIUM_ACCRUAL_INTERVAL_HOURS', def: 4, min: 1, max: 168, group: 'economy' },
};

let overrides = null; // кэш: перечитывается из базы только при изменении

function loadOverrides() {
  if (overrides) return overrides;
  try {
    const row = getDb().prepare('SELECT value FROM kv WHERE key = ?').get(KV_KEY);
    const parsed = row ? JSON.parse(row.value) : {};
    overrides = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    overrides = {};
  }
  return overrides;
}

const clampInt = (value, def) => Math.min(def.max, Math.max(def.min, Math.floor(value)));

function envValue(key) {
  const def = DEFS[key];
  const raw = Number(process.env[def.env]);
  return Number.isFinite(raw) && raw >= def.min ? clampInt(raw, def) : def.def;
}

function getLimit(key) {
  const def = DEFS[key];
  if (!def) throw new Error(`Неизвестный лимит: ${key}`);
  const override = loadOverrides()[key];
  return Number.isFinite(override) ? clampInt(override, def) : envValue(key);
}

/** Список для админ-панели: текущее значение, значение из .env/умолчания и откуда взято текущее. */
function listLimits() {
  const current = loadOverrides();
  return Object.entries(DEFS).map(([key, def]) => ({
    key,
    label: def.label,
    group: def.group,
    env: def.env,
    min: def.min,
    max: def.max,
    value: getLimit(key),
    baseValue: envValue(key),
    overridden: Number.isFinite(current[key]),
  }));
}

/**
 * values: { ключ: число | null }. null - сбросить к значению из .env.
 * Бросает Error с понятным текстом, если значение недопустимо.
 */
function setLimits(values) {
  const next = { ...loadOverrides() };
  const changes = {};

  Object.entries(values || {}).forEach(([key, raw]) => {
    const def = DEFS[key];
    if (!def) throw new Error(`Неизвестный лимит: ${key}`);
    const before = getLimit(key);

    if (raw === null) {
      delete next[key];
    } else {
      const value = Number(raw);
      if (!Number.isInteger(value) || value < def.min || value > def.max) {
        throw new Error(`«${def.label}»: целое число от ${def.min} до ${def.max}.`);
      }
      next[key] = value;
    }

    overrides = next; // чтобы getLimit ниже увидел новое значение
    const after = getLimit(key);
    if (after !== before) changes[key] = { from: before, to: after };
  });

  getDb().prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KV_KEY, JSON.stringify(next));
  overrides = next;
  return changes;
}

/** Лимит размера файла для тарифа. Premium никогда не меньше обычного, даже если задано наоборот. */
function uploadLimitMb(tier) {
  const base = getLimit('maxUploadMb');
  return tier === 'premium' ? Math.max(base, getLimit('premiumMaxUploadMb')) : base;
}

/** Файлов в одной задаче для тарифа (у Premium не меньше, чем у обычных). */
function filesLimit(tier) {
  const base = getLimit('maxFilesPerTask');
  return tier === 'premium' ? Math.max(base, getLimit('premiumMaxFilesPerTask')) : base;
}

/** Сколько минут хранится результат для тарифа (у Premium не меньше, чем у обычных). */
function storageMinutesFor(tier) {
  const base = getLimit('storageMinutes');
  return tier === 'premium' ? Math.max(base, getLimit('premiumStorageMinutes')) : base;
}

/** Лимиты Фейк-чата для тарифа (у Premium не меньше, чем у обычных). */
function fakechatLimits(tier) {
  const premium = tier === 'premium';
  const pick = (base, prem) => (premium ? Math.max(getLimit(base), getLimit(prem)) : getLimit(base));
  return {
    maxMessages: pick('fakechatMaxMessages', 'premiumFakechatMaxMessages'),
    maxText: pick('fakechatMaxText', 'premiumFakechatMaxText'),
    maxImageMb: premium ? Math.max(getLimit('fakechatMaxImageMb'), getLimit('premiumMaxUploadMb')) : getLimit('fakechatMaxImageMb'),
    maxWallpapers: pick('fakechatWallpapers', 'premiumFakechatWallpapers'),
    rendersPerMinute: pick('fakechatRendersPerMinute', 'premiumFakechatRendersPerMinute'),
  };
}

/** Наибольший возможный лимит файла (для nginx client_max_body_size). */
function maxPossibleUploadMb() {
  return Math.max(uploadLimitMb('default'), uploadLimitMb('premium'));
}

/** Параметры пассивного начисления баланса для тарифа. */
function accrualFor(tier) {
  const premium = tier === 'premium';
  return {
    amount: getLimit(premium ? 'premiumAccrualAmount' : 'accrualAmount'),
    intervalMs: getLimit(premium ? 'premiumAccrualIntervalHours' : 'accrualIntervalHours') * 60 * 60 * 1000,
  };
}

/** Только для тестов: сбросить кэш. */
function resetCache() { overrides = null; }

module.exports = { DEFS, fakechatLimits, getLimit, listLimits, setLimits, uploadLimitMb, filesLimit, storageMinutesFor, maxPossibleUploadMb, accrualFor, resetCache };
