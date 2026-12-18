const express = require('express');
const multer = require('multer');
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { getConfig } = require('../config');
const { verifyDownload } = require('../auth');
const { trackUser, getUserById } = require('../../utils/userStore');
const { touchActivity, getAccrualStatus } = require('../../utils/economyStore');
const { isAdminId } = require('../../utils/admins');
const { premiumInfo, publicPremium, tierOf, SUBSCRIPTION_DAYS } = require('../../utils/premium');
const { uploadLimitMb, filesLimit, storageMinutesFor, accrualFor } = require('../../utils/limitsStore');
const { requiredRequestMb } = require('../nginxSync');
const { createPremiumInvoice, createDonateInvoice, validDonateAmount, DONATE_MIN, DONATE_MAX } = require('../payments');
const paymentStore = require('../../utils/paymentStore');
const { submitBankClaim, bankComment } = require('../../utils/paymentFlow');
const { getDb } = require('../../utils/db');
const { loadCatalog, isToolEnabled, disabledToolIds, serverToolIds } = require('../catalog');
const { sanitizeParams } = require('../params');
const { botActionFor } = require('../toolRunners');
const tasks = require('../tasks');
const { hasView, loadView } = require('../viewData');
const { createGamesRouter } = require('./games');
const { createDurakRouter } = require('./durak');
const { createPvpRouter } = require('./pvp');
const { createInstantRouter } = require('./instant');
const { writeZip } = require('../zip');
const { COMMAND_GROUPS, TEXT_COMMAND_GROUPS } = require('../../content/commandsContent');
const { rateLimit } = require('../rateLimit');

const MB = 1024 * 1024;
const CHAT_FILE_TTL_MS = 15 * 60 * 1000;

// Для скачивания (не предпросмотра) нужен настоящий тип файла: часть клиентов Telegram хуже справляется с application/octet-stream.
const DOWNLOAD_MIME = {
  pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv; charset=utf-8',
};

const MIME_BY_EXT = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav', opus: 'audio/ogg', aac: 'audio/aac',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
};

// Роли - собственные роли бота, никак не связанные с Telegram Premium:
// admin - по ADMIN_ID в .env, premium - оплаченная подписка (Telegram Stars) или выдана администратором, все остальные - default.
function roleOf(userRow, telegramUser) {
  if (isAdminId(telegramUser.id)) return 'admin';
  return premiumInfo(telegramUser.id).active ? 'premium' : 'default';
}

function extOf(name) {
  return path.extname(String(name || '')).slice(1).toLowerCase();
}

function fail(res, status, message, code = 'bad_request') {
  return res.status(status).json({ error: code, message });
}

// Лимиты меняются из админ-панели и зависят от тарифа пользователя, а multer фиксирует их при создании,
// поэтому загрузчики создаются под конкретную пару (размер файла, число файлов) и кэшируются.
const uploaders = new Map();
function uploaderFor(maxMb, maxFiles) {
  const key = `${maxMb}:${maxFiles}`;
  if (!uploaders.has(key)) {
    const incoming = path.join(getConfig().tasksDir, '_incoming');
    const storage = multer.diskStorage({
      destination: (req, file, cb) => fs.mkdir(incoming, { recursive: true }).then(() => cb(null, incoming), cb),
      filename: (req, file, cb) => cb(null, crypto.randomBytes(12).toString('hex')),
    });
    uploaders.set(key, multer({
      storage,
      limits: { fileSize: maxMb * MB, files: maxFiles, fields: 12, fieldSize: 64 * 1024, parts: maxFiles + 14 },
    }));
    if (uploaders.size > 20) uploaders.delete(uploaders.keys().next().value);
  }
  return uploaders.get(key);
}

/** Лимиты текущего пользователя для /me и проверок загрузки. */
function limitsFor(userId) {
  const tier = tierOf(userId);
  return {
    tier,
    maxUploadMb: uploadLimitMb(tier),
    baseMaxUploadMb: uploadLimitMb('default'),
    premiumMaxUploadMb: uploadLimitMb('premium'),
    maxFiles: filesLimit(tier),
    baseMaxFiles: filesLimit('default'),
    premiumMaxFiles: filesLimit('premium'),
    storageMinutes: storageMinutesFor(tier),
    baseStorageMinutes: storageMinutesFor('default'),
    premiumStorageMinutes: storageMinutesFor('premium'),
  };
}

/** Данные для экрана «Оплата на банку» (null, если ссылка на банку не настроена - способ скрывается). */
function bankInfo(telegramUser) {
  const cfg = getConfig();
  if (!cfg.bankJarUrl) return null;
  const pending = paymentStore.pendingForUser(telegramUser.id);
  return {
    url: cfg.bankJarUrl,
    amount: cfg.bankPrice,
    currency: cfg.bankCurrency,
    comment: bankComment(telegramUser),
    pending: pending ? { id: pending.id, createdAt: pending.createdAt } : null,
  };
}

function parseJsonField(value, fallback) {
  try { const parsed = JSON.parse(value); return parsed ?? fallback; } catch (err) { return fallback; }
}

function createApiRouter(bot) {
  const router = express.Router();

  // Любое обращение к Mini App - это "действие пользователя": от него считаются 2 суток начислений баланса.
  // Запись в базу не чаще раза в минуту на пользователя.
  const lastTouch = new Map();
  router.use((req, res, next) => {
    const id = req.auth?.user?.id;
    const now = Date.now();
    if (id && now - (lastTouch.get(id) || 0) > 60 * 1000) {
      lastTouch.set(id, now);
      touchActivity(id);
      if (lastTouch.size > 5000) lastTouch.clear();
    }
    next();
  });

  /* ------------------------------------------------------------ me / config */

  router.get('/me', (req, res) => {
    const { user } = req.auth;
    trackUser(user); // открытие Mini App - такое же действие пользователя, как сообщение боту
    touchActivity(user.id);
    const row = getUserById(user.id);
    const balance = getAccrualStatus(user.id);
    const premium = premiumInfo(user.id);
    const limits = limitsFor(user.id);

    res.json({
      id: user.id,
      name: [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Гость',
      username: user.username ? `@${user.username}` : null,
      photoUrl: /^https:\/\/[^\s"'<>]+$/.test(String(user.photo_url || '')) ? user.photo_url : null,
      lang: user.language_code || 'ru',
      role: roleOf(row, user),
      premium: publicPremium(premium),
      limits: {
        maxUploadMb: limits.maxUploadMb, baseMaxUploadMb: limits.baseMaxUploadMb, premiumMaxUploadMb: limits.premiumMaxUploadMb,
        maxFiles: limits.maxFiles, baseMaxFiles: limits.baseMaxFiles, premiumMaxFiles: limits.premiumMaxFiles,
        storageMinutes: limits.storageMinutes, baseStorageMinutes: limits.baseStorageMinutes, premiumStorageMinutes: limits.premiumStorageMinutes,
      },
      isAdmin: req.auth.isAdmin,
      balance: balance.balance,
      accrual: { amount: balance.amount, msUntilNext: balance.msUntilNext, intervalMs: balance.intervalMs, inactivityDays: balance.inactivityDays },
      stats: { actions: row?.actionsCount || 0, operations: row?.operationsCount || 0 },
    });
  });

  router.get('/config', (req, res) => {
    const cfg = getConfig();
    res.json({
      version: cfg.version,
      build: cfg.build,
      bot: bot?.botInfo?.username || process.env.BOT_USERNAME || 'toolkit_tgbot',
      maxUploadMb: cfg.maxUploadMb,
      premiumMaxUploadMb: Math.max(cfg.maxUploadMb, cfg.premiumMaxUploadMb),
      storageMinutes: storageMinutesFor('default'),
      premiumStorageMinutes: storageMinutesFor('premium'),
      maxFilesPerTask: filesLimit('default'),
      premiumMaxFilesPerTask: filesLimit('premium'),
      links: cfg.links,
      serverTools: serverToolIds(),
      // Администратору доступно всё, даже отключённое для остальных.
      disabledTools: req.auth.isAdmin ? [] : disabledToolIds(),
      commands: [...COMMAND_GROUPS, ...TEXT_COMMAND_GROUPS].flatMap((g) => g.commands.map(([cmd, desc]) => [`/${cmd}`, desc])),
    });
  });

  /* ------------------------------------------------------- premium / donate */

  const payLimiter = rateLimit({ windowMs: 60 * 1000, max: 10, key: (req) => `pay:${req.auth.user.id}`, message: 'Слишком много запросов оплаты. Подождите минуту.' });

  // Всё, что нужно экрану Premium: статус, цена и сравнение лимитов. Цены и лимиты берутся с сервера, не из клиента.
  router.get('/premium', (req, res) => {
    const cfg = getConfig();
    const info = premiumInfo(req.auth.user.id);
    res.json({
      ...publicPremium(info),
      price: { stars: cfg.premiumStars, days: SUBSCRIPTION_DAYS },
      limits: {
        default: { maxUploadMb: uploadLimitMb('default'), maxFiles: filesLimit('default'), storageMinutes: storageMinutesFor('default'), accrualAmount: accrualFor('default').amount, accrualHours: accrualFor('default').intervalMs / 3600000 },
        premium: { maxUploadMb: uploadLimitMb('premium'), maxFiles: filesLimit('premium'), storageMinutes: storageMinutesFor('premium'), accrualAmount: accrualFor('premium').amount, accrualHours: accrualFor('premium').intervalMs / 3600000 },
      },
      payAvailable: Boolean(bot),
      admin: isAdminId(req.auth.user.id), // администратору Premium-лимиты положены по роли: покупать нечего
      bank: bankInfo(req.auth.user),
      bankMissing: isAdminId(req.auth.user.id) && !getConfig().bankJarUrl,
    });
  });

  // «Я оплатил(а)» на банку: заявка уходит администраторам в бот, Premium выдаётся вручную после сверки перевода.
  router.post('/premium/bank/claim', payLimiter, async (req, res) => {
    const cfg = getConfig();
    if (!bot || !cfg.bankJarUrl) return fail(res, 503, 'Оплата на банку сейчас недоступна.', 'unavailable');
    try {
      const { payment, created, tooMany } = await submitBankClaim(bot.telegram, req.auth.user, { amount: cfg.bankPrice, currency: cfg.bankCurrency });
      if (tooMany) return fail(res, 429, `Слишком много заявок за сутки (не более ${paymentStore.MAX_CLAIMS_PER_DAY}). Если оплата не дошла, напишите в боте: Настройки → Feedback.`, 'too_many');
      return res.json({ id: payment.id, created, status: payment.status, comment: payment.comment, createdAt: payment.createdAt });
    } catch (err) {
      console.error('bank claim:', err);
      return fail(res, 502, 'Не удалось отправить заявку. Попробуйте позже.', 'claim_failed');
    }
  });

  router.post('/premium/invoice', payLimiter, async (req, res) => {
    if (!bot) return fail(res, 503, 'Оплата сейчас недоступна.', 'unavailable');
    try {
      return res.json({ link: await createPremiumInvoice(bot) });
    } catch (err) {
      console.error('createInvoiceLink (premium):', err);
      return fail(res, 502, 'Не удалось создать счёт. Попробуйте позже.', 'invoice_failed');
    }
  });

  router.get('/donate', (req, res) => {
    const cfg = getConfig();
    res.json({ amounts: cfg.donateAmounts, min: DONATE_MIN, max: DONATE_MAX, links: cfg.donateLinks, starsAvailable: Boolean(bot) });
  });

  router.post('/donate/invoice', payLimiter, async (req, res) => {
    const amount = validDonateAmount(req.body?.amount);
    if (!amount) return fail(res, 400, `Сумма - целое число от ${DONATE_MIN} до ${DONATE_MAX} ⭐.`);
    if (!bot) return fail(res, 503, 'Оплата сейчас недоступна.', 'unavailable');
    try {
      return res.json({ link: await createDonateInvoice(bot, amount) });
    } catch (err) {
      console.error('createInvoiceLink (donate):', err);
      return fail(res, 502, 'Не удалось создать счёт. Попробуйте позже.', 'invoice_failed');
    }
  });

  /* ------------------------------------------------------------- chat files */

  router.get('/chat-files', (req, res) => {
    const rows = getDb().prepare('SELECT * FROM chat_files WHERE user_id = ? AND saved_at > ? ORDER BY saved_at DESC LIMIT 8')
      .all(req.auth.user.id, Date.now() - CHAT_FILE_TTL_MS);
    res.json(rows.map((r) => ({
      id: r.id, name: String(r.file_name).replace(/^(photo|video-note|video|voice|audio|animation|sticker)-\d{10,}/, '$1'), size: r.file_size, section: r.section,
      leftMinutes: Math.max(1, Math.ceil((r.saved_at + CHAT_FILE_TTL_MS - Date.now()) / 60000)),
    })));
  });

  /* ------------------------------------------------------------------ tasks */

  router.get('/tasks', (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    res.json(tasks.listTaskRows(req.auth.user.id, limit).map(tasks.serialize));
  });

  router.get('/tasks/:id', (req, res) => {
    const row = tasks.getTaskRow(req.params.id);
    if (!row || row.user_id !== req.auth.user.id) return fail(res, 404, 'Задача не найдена.', 'not_found');
    return res.json(tasks.serialize(row));
  });

  const createLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, key: (req) => `create:${req.auth.user.id}`, message: 'Слишком много запусков. Подождите минуту.' });

  router.post('/tasks', createLimiter, (req, res, next) => {
    const cfg = getConfig();
    const { maxUploadMb, maxFiles } = limitsFor(req.auth.user.id);
    req.maxFiles = maxFiles;
    // Потолок всего запроса - то же число, которое scripts/sync-nginx-limits.js записывает в nginx.
    const requestCapMb = requiredRequestMb();
    if (Number(req.headers['content-length']) > requestCapMb * MB) return fail(res, 413, `Запрос больше ${requestCapMb} МБ.`, 'too_large');

    return uploaderFor(maxUploadMb, maxFiles).array('files', maxFiles)(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return fail(res, 413, `Файл больше ${maxUploadMb} МБ.`, 'too_large');
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return fail(res, 400, `Можно загрузить не больше ${maxFiles} файлов за раз.`);
      return fail(res, 400, 'Не удалось принять файл.');
    });
  }, async (req, res) => {
    const cfg = getConfig();
    const files = req.files || [];
    const discard = () => Promise.all(files.map((f) => fs.rm(f.path, { force: true }).catch(() => {})));

    try {
      const { user } = req.auth;
      const catalog = loadCatalog();
      const tool = catalog.byId.get(String(req.body.toolId || ''));

      if (!tool) { await discard(); return fail(res, 404, 'Инструмент не найден.', 'not_found'); }
      if (tool.runner !== 'server') {
        await discard();
        return fail(res, 409, 'Этот инструмент работает в чате с ботом.', 'bot_only');
      }
      if (!req.auth.isAdmin && !isToolEnabled(tool)) { await discard(); return fail(res, 403, 'Раздел временно отключён администратором.', 'disabled'); }
      if (tasks.countActive(user.id) >= cfg.maxActivePerUser) {
        await discard();
        return fail(res, 429, `Одновременно можно выполнять не больше ${cfg.maxActivePerUser} задач. Дождитесь завершения.`, 'busy');
      }

      const params = sanitizeParams(tool, parseJsonField(req.body.params, {}));
      const text = String(req.body.text || '').slice(0, tool.maxText || 4000);
      const url = String(req.body.url || '').trim().slice(0, 2000);
      const names = parseJsonField(req.body.fileNames, []);
      const chatIds = parseJsonField(req.body.chatFileIds, []).map(Number).filter(Number.isInteger).slice(0, req.maxFiles);

      if (tool.input === 'text' && !text.trim()) { await discard(); return fail(res, 400, 'Введите текст.'); }
      if (tool.input === 'url' && !(url || text).trim()) { await discard(); return fail(res, 400, 'Введите адрес.'); }

      const uploads = [];
      if (tool.input === 'file') {
        const chatRows = chatIds.length
          ? getDb().prepare(`SELECT * FROM chat_files WHERE user_id = ? AND saved_at > ? AND id IN (${chatIds.map(() => '?').join(',')})`).all(user.id, Date.now() - CHAT_FILE_TTL_MS, ...chatIds)
          : [];
        const chatById = new Map(chatRows.map((r) => [r.id, r]));
        const ordered = chatIds.map((id) => chatById.get(id)).filter(Boolean);
        const total = ordered.length + files.length;
        if (total > req.maxFiles) { await discard(); return fail(res, 400, `Можно загрузить не больше ${req.maxFiles} файлов за раз.`); }
        const needed = tool.slots ? tool.slots.length : (tool.multi ? 1 : 1);

        if (total < needed) { await discard(); return fail(res, 400, tool.slots ? `Нужно файлов: ${needed}.` : 'Выберите файл.'); }
        if (tool.slots && total !== needed) { await discard(); return fail(res, 400, `Нужно файлов: ${needed}.`); }

        const chatEntries = new Map(ordered.map((r) => [`c:${r.id}`, { chatFile: { fileId: r.file_id, name: r.file_name, size: r.file_size } }]));
        const uploadEntries = new Map(files.map((f, i) => [`u:${i}`, { tmp: f, name: String(names[i] || f.originalname || 'file').slice(0, 200) }]));

        // Клиент присылает порядок файлов (важен для склейки и слотов "видео + водяной знак"),
        // в том числе когда часть файлов взята из чата, а часть загружена. Без order: сначала чат, затем загрузки.
        const entries = [];
        const used = new Set();
        for (const token of parseJsonField(req.body.order, []).filter((t) => typeof t === 'string')) {
          const entry = chatEntries.get(token) || uploadEntries.get(token);
          if (entry && !used.has(token)) { entries.push(entry); used.add(token); }
        }
        [...chatEntries, ...uploadEntries].forEach(([token, entry]) => { if (!used.has(token)) entries.push(entry); });
        for (let i = 0; i < entries.length; i += 1) {
          const entry = entries[i];
          const name = entry.chatFile ? entry.chatFile.name : entry.name;
          const allowed = (tool.slots ? tool.slots[i]?.formats : tool.formats) || [];
          const slotMaxMb = tool.slots?.[i]?.maxMb;
          const entrySize = entry.chatFile ? entry.chatFile.size : entry.tmp.size;
          if (slotMaxMb && entrySize > slotMaxMb * MB) {
            await discard();
            return fail(res, 413, `Файл «${name}» больше ${slotMaxMb} МБ - для этого слота это максимум.`, 'too_large');
          }
          if (allowed.length && !allowed.includes(extOf(name))) {
            await discard();
            return fail(res, 400, `Формат «${extOf(name) || 'без расширения'}» не поддерживается этим инструментом.`);
          }
        }

        const idx = { n: 0 };
        for (const entry of entries) {
          if (entry.chatFile) uploads.push({ chatFile: entry.chatFile });
          else {
            idx.n += 1;
            const safe = path.basename(entry.name).replace(/[^\p{L}\p{N}._ ()-]/gu, '_') || 'file';
            uploads.push({ name: entry.name, stored: `${String(idx.n).padStart(2, '0')}-${safe}`, size: entry.tmp.size, mime: entry.tmp.mimetype, tmp: entry.tmp.path });
          }
        }
      }

      trackUser(user);
      touchActivity(user.id);

      const id = tasks.createTask({ user, tool, uploads: uploads.map(({ tmp, ...rest }) => rest), params, text: tool.input === 'text' ? text : '', url: tool.input === 'url' ? (url || text) : '' });
      const row = tasks.getTaskRow(id);

      if (uploads.some((u) => u.tmp)) {
        const inDir = path.join(row.work_dir, 'in');
        await fs.mkdir(inDir, { recursive: true });
        for (const u of uploads.filter((x) => x.tmp)) {
          // eslint-disable-next-line no-await-in-loop
          await fs.rename(u.tmp, path.join(inDir, u.stored));
        }
      }

      tasks.enqueue(id);
      return res.status(201).json(tasks.serialize(tasks.getTaskRow(id)));
    } catch (err) {
      console.error('create task error:', err);
      await discard();
      return fail(res, 500, 'Не удалось создать задачу.', 'server_error');
    }
  });

  router.post('/tasks/:id/cancel', (req, res) => {
    const row = tasks.getTaskRow(req.params.id);
    if (!row || row.user_id !== req.auth.user.id) return fail(res, 404, 'Задача не найдена.', 'not_found');
    tasks.cancelTask(row.id);
    return res.json(tasks.serialize(tasks.getTaskRow(row.id)));
  });

  router.post('/tasks/:id/retry', async (req, res) => {
    const row = tasks.getTaskRow(req.params.id);
    if (!row || row.user_id !== req.auth.user.id) return fail(res, 404, 'Задача не найдена.', 'not_found');
    if (tasks.countActive(req.auth.user.id) >= getConfig().maxActivePerUser) return fail(res, 429, 'Слишком много активных задач.', 'busy');
    const result = await tasks.retryTask(row, req.auth.user);
    if (result.error) return fail(res, 410, result.error, 'gone');
    return res.status(201).json(tasks.serialize(tasks.getTaskRow(result.id)));
  });

  router.delete('/tasks/:id', async (req, res) => {
    const row = tasks.getTaskRow(req.params.id);
    if (!row || row.user_id !== req.auth.user.id) return fail(res, 404, 'Задача не найдена.', 'not_found');
    if (tasks.ACTIVE.includes(row.status)) tasks.cancelTask(row.id);
    await fs.rm(row.work_dir, { recursive: true, force: true }).catch(() => {});
    getDb().prepare('DELETE FROM web_tasks WHERE id = ?').run(row.id);
    return res.json({ ok: true });
  });

  const sendLimiter = rateLimit({ windowMs: 60 * 1000, max: 6, key: (req) => `send:${req.auth.user.id}`, message: 'Слишком часто. Подождите минуту.' });
  router.post('/tasks/:id/send', sendLimiter, async (req, res) => {
    const row = tasks.getTaskRow(req.params.id);
    if (!row || row.user_id !== req.auth.user.id) return fail(res, 404, 'Задача не найдена.', 'not_found');
    if (row.status !== 'completed' || row.files_deleted || row.expires_at < Date.now()) return fail(res, 410, 'Результат уже недоступен.', 'gone');
    try {
      await tasks.sendResultToChat(row, { asFile: req.body?.asFile === true });
      return res.json({ ok: true });
    } catch (err) {
      console.error('send to chat error:', err.message);
      if (err.expose) return fail(res, 413, err.expose, 'too_large');
      return fail(res, 502, 'Не удалось отправить в чат. Откройте чат с ботом и нажмите «Старт».', 'send_failed');
    }
  });

  // Какие игры Mini App выключены администратором (клиент прячет их в списке).
  router.get('/games/flags', (req, res) => res.json({ disabled: req.auth.isAdmin ? [] : require('../gameFlags').disabledGames() }));
  router.use('/games', createGamesRouter());
  router.use('/crash', require('./crash').createCrashRouter());
  router.use('/poker', require('./poker').createPokerRouter(() => bot?.botInfo?.username || process.env.BOT_USERNAME));
  router.use('/fakechat', require('./fakechat').createFakechatRouter());
  router.use('/durak', createDurakRouter(() => bot?.botInfo?.username || process.env.BOT_USERNAME));
  router.use('/instant', createInstantRouter());
  router.use('/pvp', createPvpRouter(() => bot?.botInfo?.username || process.env.BOT_USERNAME));

  /* ----------------------------------------------- витрины (Steam / Epic) */

  const viewLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, key: (req) => `view:${req.auth.user.id}`, message: 'Слишком часто. Подождите минуту.' });
  router.get('/view/:toolId/:tab', viewLimiter, async (req, res) => {
    const tool = loadCatalog().byId.get(req.params.toolId);
    if (!tool || tool.runner !== 'view' || !hasView(tool.id)) return fail(res, 404, 'Раздел не найден.', 'not_found');
    if (!req.auth.isAdmin && !isToolEnabled(tool)) return fail(res, 403, 'Раздел временно отключён администратором.', 'disabled');
    try {
      const data = await loadView(tool.id, req.params.tab, {
        force: req.query.refresh === '1', sort: String(req.query.sort || 'default'), offset: req.query.offset, limit: req.query.limit, currency: String(req.query.currency || 'usd').toLowerCase(),
      });
      return res.json({
        tab: req.params.tab, items: data.items, total: data.total, offset: data.offset, hasMore: data.hasMore, sort: data.sort, currency: data.currency,
        updatedAt: data.at, stale: Boolean(data.stale),
      });
    } catch (err) {
      if (err.status === 404) return fail(res, 404, err.message, 'not_found');
      return fail(res, 502, err.message || 'Не удалось получить данные.', 'upstream');
    }
  });

  /* ---------------------------------------- подписка на бесплатные раздачи Epic */

  const epicSub = require('../../utils/epicSubscriptionStore');
  const subLimiter = rateLimit({ windowMs: 60 * 1000, max: 10, key: (req) => `epicsub:${req.auth.user.id}`, message: 'Слишком часто. Подождите минуту.' });

  router.get('/epic/subscription', (req, res) => res.json({ subscribed: epicSub.isSubscribed(req.auth.user.id) }));

  router.put('/epic/subscription', subLimiter, async (req, res) => {
    const userId = req.auth.user.id;
    const enabled = req.body?.enabled === true;
    if (!enabled) { epicSub.unsubscribe(userId); return res.json({ subscribed: false }); }
    if (epicSub.isSubscribed(userId)) return res.json({ subscribed: true });
    if (!bot) return fail(res, 503, 'Уведомления сейчас недоступны.', 'unavailable');
    try {
      // Бот может писать пользователю только после «Старт»: проверяем сразу, а не молча теряем уведомления.
      await bot.telegram.sendMessage(userId, '🔔 Подписка включена: напишу здесь, когда в Epic Games начнётся новая бесплатная раздача. Отключить можно в Mini App (Epic Games → Бесплатные) или в боте.');
    } catch (err) {
      return fail(res, 409, 'Не удалось написать вам в чат. Откройте чат с ботом, нажмите «Старт» и повторите.', 'bot_blocked');
    }
    epicSub.subscribe(userId);
    return res.json({ subscribed: true });
  });

  /* -------------------------------------------------- tool -> bot handoff */

  router.get('/handoff/:toolId', (req, res) => {
    const tool = loadCatalog().byId.get(req.params.toolId);
    if (!tool) return fail(res, 404, 'Инструмент не найден.', 'not_found');
    return res.json({ toolId: tool.id, startParam: botActionFor(tool.id) ? `t_${tool.id}` : '' });
  });

  return router;
}

/* Скачивание: ссылки подписаны (HMAC), поэтому открываются без заголовка авторизации. */
function createDownloadRouter() {
  const router = express.Router();
  router.use(require('./fakechat').createFakechatDownloadRouter());

  router.get('/dl/:id/:part', async (req, res) => {
    const { id, part } = req.params;
    const { e, u, s } = req.query;
    if (!verifyDownload(id, part, u, e, s)) return res.status(403).send('Ссылка недействительна или устарела.');

    const row = tasks.getTaskRow(id);
    if (!row || String(row.user_id) !== String(u) || row.status !== 'completed' || row.files_deleted) return res.status(404).send('Файл больше недоступен.');

    let result;
    try { result = JSON.parse(row.result); } catch (err) { return res.status(404).send('Нет результата.'); }
    const files = result.files || [];

    if (part === 'all') {
      if (!files.length) return res.status(404).send('Нет файлов.');
      const base = path.parse(row.file_name || 'result').name.slice(0, 60) || 'result';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="result.zip"; filename*=UTF-8''${encodeURIComponent(`${base}-result.zip`)}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      try { await writeZip(res, files); } catch (err) { res.destroy(); }
      return undefined;
    }

    const file = files[Number(part)];
    if (!file) return res.status(404).send('Файл не найден.');

    const ext = extOf(file.name);
    const inline = req.query.inline === '1' && tasks.previewKind(file.name);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; media-src 'self'; img-src 'self'");
    res.setHeader('Content-Type', inline ? MIME_BY_EXT[ext] : (DOWNLOAD_MIME[ext] || 'application/octet-stream'));
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="download.${ext || 'bin'}"; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.sendFile(file.path, { dotfiles: 'allow', headers: {} }, (err) => {
      if (err && !res.headersSent) res.status(404).send('Файл больше недоступен.');
    });
  });

  return router;
}

module.exports = { createApiRouter, createDownloadRouter, roleOf };
