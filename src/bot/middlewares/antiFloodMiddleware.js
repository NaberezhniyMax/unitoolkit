const { getDb } = require('../../utils/db');
const { getAdminIds, isAdminId } = require('../../utils/admins');

// Защита от флуда и перегрузки бота.
//  - скользящее окно по числу апдейтов на пользователя (общее и отдельное для тяжёлых - файлов/медиа);
//  - лимит одновременно обрабатываемых апдейтов одного пользователя (чтобы нельзя было
//    забить воркеры десятком параллельных тяжёлых операций);
//  - эскалация: при нарушении пользователь получает временный мут, каждое повторное
//    нарушение удлиняет мут (30 с -> 5 мин -> 30 мин -> 6 ч); бан хранится в SQLite и
//    переживает перезапуск бота;
//  - апдейты от других ботов отбрасываются, администраторы лимитами не ограничиваются.

const GENERAL_LIMIT = { max: 20, windowMs: 10 * 1000 };
const HEAVY_LIMIT = { max: 15, windowMs: 60 * 1000 };
const MAX_IN_FLIGHT = 4;

const BAN_STEPS_MS = [30 * 1000, 5 * 60 * 1000, 30 * 60 * 1000, 6 * 60 * 60 * 1000];
const STRIKES_RESET_AFTER_MS = 24 * 60 * 60 * 1000; // давно не нарушал - счётчик нарушений обнуляется
const NOTIFY_ADMINS_FROM_STRIKE = 3;

const HEAVY_MESSAGE_KEYS = ['document', 'photo', 'video', 'audio', 'voice', 'video_note', 'animation', 'sticker'];

const windows = new Map(); // userId -> { general: number[], heavy: number[] }
const inFlight = new Map(); // userId -> number
const bans = new Map(); // userId -> { until, strikes, updatedAt }
let loaded = false;

function loadBans() {
  if (loaded) return;
  loaded = true;
  try {
    const db = getDb();
    db.prepare('DELETE FROM bans WHERE until < ? AND updated_at < ?').run(Date.now(), Date.now() - STRIKES_RESET_AFTER_MS);
    db.prepare('SELECT * FROM bans').all().forEach((r) => {
      bans.set(r.user_id, { until: r.until, strikes: r.strikes, updatedAt: r.updated_at });
    });
  } catch (err) {
    console.error('⚠️ Не удалось загрузить список банов:', err.message);
  }
}

function persistBan(userId, ban, reason) {
  try {
    getDb().prepare(`INSERT INTO bans (user_id, until, strikes, reason, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET until = excluded.until, strikes = excluded.strikes, reason = excluded.reason, updated_at = excluded.updated_at`)
      .run(userId, ban.until, ban.strikes, reason, ban.updatedAt);
  } catch (err) {
    console.error('⚠️ Не удалось сохранить бан:', err.message);
  }
}

function isHeavyUpdate(ctx) {
  const message = ctx.message;
  if (!message) return false;
  return HEAVY_MESSAGE_KEYS.some((key) => message[key]);
}

function hit(list, limit, now) {
  while (list.length && now - list[0] > limit.windowMs) list.shift();
  list.push(now);
  return list.length > limit.max;
}

function humanDuration(ms) {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds} сек.`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} мин.`;
  return `${Math.ceil(minutes / 60)} ч.`;
}

async function notifyAdminsAboutAbuse(ctx, userId, strikes, durationMs) {
  const from = ctx.from || {};
  const label = from.username ? `@${from.username}` : (from.first_name || `id ${userId}`);
  const text = `🛡 Антифлуд: ${label} (${userId}) получил мут на ${humanDuration(durationMs)} (нарушение №${strikes}).`;
  await Promise.all(getAdminIds().map((adminId) => ctx.telegram.sendMessage(adminId, text).catch(() => {})));
}

function createAntiFloodMiddleware() {
  // Чистим неактивные окна, чтобы Map не рос бесконечно.
  setInterval(() => {
    const now = Date.now();
    windows.forEach((w, id) => {
      const last = Math.max(w.general[w.general.length - 1] || 0, w.heavy[w.heavy.length - 1] || 0);
      if (now - last > 5 * 60 * 1000) windows.delete(id);
    });
    bans.forEach((ban, id) => {
      if (ban.until < now && now - ban.updatedAt > STRIKES_RESET_AFTER_MS) bans.delete(id);
    });
  }, 5 * 60 * 1000).unref();

  return async (ctx, next) => {
    const from = ctx.from;
    if (!from?.id) return next();
    if (from.is_bot) return undefined; // другие боты нам не пишут
    if (isAdminId(from.id)) return next();

    loadBans();
    const userId = String(from.id);
    const now = Date.now();

    const ban = bans.get(userId);
    if (ban && ban.until > now) {
      // Во время мута молчим: ответ на каждый спам-апдейт только усилил бы нагрузку.
      return undefined;
    }

    let w = windows.get(userId);
    if (!w) {
      w = { general: [], heavy: [] };
      windows.set(userId, w);
    }

    const overGeneral = hit(w.general, GENERAL_LIMIT, now);
    const overHeavy = isHeavyUpdate(ctx) ? hit(w.heavy, HEAVY_LIMIT, now) : false;

    if (overGeneral || overHeavy) {
      const previous = bans.get(userId);
      const stale = !previous || now - previous.updatedAt > STRIKES_RESET_AFTER_MS;
      const strikes = (stale ? 0 : previous.strikes) + 1;
      const duration = BAN_STEPS_MS[Math.min(strikes, BAN_STEPS_MS.length) - 1];
      const next_ = { until: now + duration, strikes, updatedAt: now };
      bans.set(userId, next_);
      persistBan(userId, next_, overHeavy ? 'heavy-flood' : 'flood');
      w.general.length = 0;
      w.heavy.length = 0;

      console.warn(`🛡 Антифлуд: ${userId} замьючен на ${humanDuration(duration)} (нарушение №${strikes})`);
      if (strikes >= NOTIFY_ADMINS_FROM_STRIKE) notifyAdminsAboutAbuse(ctx, userId, strikes, duration).catch(() => {});

      const warning = `⏳ Слишком много запросов. Бот отдохнёт от вас ${humanDuration(duration)}.`;
      if (ctx.callbackQuery) await ctx.answerCbQuery(warning, { show_alert: true }).catch(() => {});
      else await ctx.reply(warning).catch(() => {});
      return undefined;
    }

    const running = inFlight.get(userId) || 0;
    if (running >= MAX_IN_FLIGHT) {
      if (ctx.callbackQuery) await ctx.answerCbQuery('⏳ Подождите, предыдущие операции ещё выполняются', { show_alert: false }).catch(() => {});
      return undefined;
    }

    inFlight.set(userId, running + 1);
    try {
      return await next();
    } finally {
      const left = (inFlight.get(userId) || 1) - 1;
      if (left <= 0) inFlight.delete(userId);
      else inFlight.set(userId, left);
    }
  };
}

module.exports = { createAntiFloodMiddleware, GENERAL_LIMIT, HEAVY_LIMIT, MAX_IN_FLIGHT, BAN_STEPS_MS };
