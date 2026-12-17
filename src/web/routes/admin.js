const express = require('express');
const { requireAdmin } = require('../auth');
const { isAdminId } = require('../../utils/admins');
const { premiumInfo, publicPremium, grantPremium } = require('../../utils/premium');
const { getDb } = require('../../utils/db');
const userStore = require('../../utils/userStore');
const economy = require('../../utils/economyStore');
const errorLog = require('../../utils/errorLogStore');
const feedbackStore = require('../../utils/feedbackStore');
const paymentStore = require('../../utils/paymentStore');
const paymentFlow = require('../../utils/paymentFlow');
const availability = require('../../utils/toolAvailability');
const { loadCatalog, sectionOfTool, toolsBySection } = require('../catalog');
const content = require('../../utils/contentStore');
const broadcast = require('../broadcast');
const { escapeHtml, truncate } = require('../../utils/textFormat');
const { roleOf } = require('./api');
const { rateLimit } = require('../rateLimit');
const limitsStore = require('../../utils/limitsStore');
const { checkNginx, requiredRequestMb } = require('../nginxSync');
const convert = require('../../services/convert');

const MAX_CONTENT_ITEMS = 5000;
const MAX_ITEM_LENGTH = 200;
const MAX_BROADCAST_LENGTH = 3500;
const MAX_REPLY_LENGTH = 3000;

const fail = (res, status, message, code = 'bad_request') => res.status(status).json({ error: code, message });
const page = (req, def = 30, max = 100) => ({
  limit: Math.min(max, Math.max(1, Number(req.query.limit) || def)),
  offset: Math.max(0, Number(req.query.offset) || 0),
});

function audit(req, action, target, details) {
  try {
    getDb().prepare('INSERT INTO admin_audit (admin_id, action, target, details, at) VALUES (?, ?, ?, ?, ?)')
      .run(req.auth.user.id, action, target === undefined ? null : String(target), details ? JSON.stringify(details) : null, Date.now());
  } catch (err) {
    console.error('audit error:', err.message);
  }
}

function userView(u) {
  const telegramLike = { id: u.id };
  return {
    id: u.id,
    username: u.username ? `@${u.username}` : null,
    name: [u.firstName, u.lastName].filter(Boolean).join(' ') || `id ${u.id}`,
    role: roleOf(u, telegramLike),
    roleOverride: u.roleOverride,
    premiumUntil: u.premiumUntil && u.premiumUntil > Date.now() ? u.premiumUntil : null, // оплаченная подписка
    premiumForever: u.roleOverride === 'premium', // выдан бессрочно
    premiumGrantUntil: u.premiumGrantUntil && u.premiumGrantUntil > Date.now() ? u.premiumGrantUntil : null, // выдан до даты
    isAdmin: isAdminId(u.id),
    balance: economy.peekBalance(u.id),
    regDate: u.firstSeenAt,
    lastActivity: u.lastSeenAt,
    actions: u.actionsCount || 0,
    operations: u.operationsCount || 0,
    blockedBot: u.blockedBot,
    blockedAt: u.blockedAt,
    lang: u.languageCode,
  };
}

function createAdminRouter(bot) {
  const router = express.Router();
  router.use(requireAdmin);

  /* --------------------------------------------------------------- overview */

  require('./poker').mountAdmin(router, { audit });

  router.get('/overview', (req, res) => {
    const users = userStore.getAllUsers();
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const db = getDb();
    res.json({
      users: users.length,
      active24h: users.filter((u) => Date.parse(u.lastSeenAt) >= dayAgo).length,
      premium: users.filter((u) => !isAdminId(u.id) && roleOf(u, { id: u.id }) === 'premium').length,
      blocked: users.filter((u) => u.blockedBot).length,
      errorsNew: errorLog.getErrorsCount({ status: errorLog.STATUS_NEW }),
      feedbackNew: feedbackStore.getFeedbackCount(feedbackStore.STATUS_NEW),
      paymentsPending: paymentStore.pendingCount(),
      tasks24h: db.prepare('SELECT COUNT(*) AS n FROM web_tasks WHERE created_at > ?').get(dayAgo).n,
      tasksActive: db.prepare(`SELECT COUNT(*) AS n FROM web_tasks WHERE status IN ('queued','processing')`).get().n,
      fakechat7d: require('../tools/fakechat/service').stats(7), // { ok, error, too_tall } за 7 дней
      epicSubscribers: require('../utils/epicSubscriptionStore').countSubscribers(),
    });
  });

  /* ------------------------------------------------------------------ users */

  router.get('/users', (req, res) => {
    const { limit, offset } = page(req);
    const q = String(req.query.q || '').trim().toLowerCase().replace(/^@/, '');
    const roleFilter = ['admin', 'premium', 'default'].includes(req.query.role) ? req.query.role : null;
    const blockedOnly = req.query.blocked === '1';
    const sort = String(req.query.sort || 'recent');

    let items = userStore.getAllUsers().map(userView);
    if (q) {
      items = items.filter((u) => String(u.id).includes(q) || (u.username || '').toLowerCase().includes(q) || u.name.toLowerCase().includes(q));
    }
    if (roleFilter) items = items.filter((u) => u.role === roleFilter);
    if (blockedOnly) items = items.filter((u) => u.blockedBot);

    const sorters = {
      recent: (a, b) => Date.parse(b.lastActivity) - Date.parse(a.lastActivity),
      new: (a, b) => Date.parse(b.regDate) - Date.parse(a.regDate),
      actions: (a, b) => b.actions - a.actions,
      operations: (a, b) => b.operations - a.operations,
      balance: (a, b) => b.balance - a.balance,
    };
    items.sort(sorters[sort] || sorters.recent);

    res.json({ total: items.length, items: items.slice(offset, offset + limit) });
  });

  router.get('/users/:id', (req, res) => {
    const user = userStore.getUserById(req.params.id);
    if (!user) return fail(res, 404, 'Пользователь не найден.', 'not_found');
    return res.json(userView(user));
  });

  router.patch('/users/:id', (req, res) => {
    const user = userStore.getUserById(req.params.id);
    if (!user) return fail(res, 404, 'Пользователь не найден.', 'not_found');

    const changes = {};
    if (req.body.balance !== undefined) {
      const balance = Number(req.body.balance);
      if (!Number.isFinite(balance) || balance < 0 || balance > 1e9) return fail(res, 400, 'Баланс - число от 0 до 1 000 000 000.');
      changes.balance = { from: economy.peekBalance(user.id), to: Math.round(balance) };
      economy.setBalance(user.id, balance);
    }

    if (req.body.role !== undefined) {
      // Роль admin выдаётся ТОЛЬКО через ADMIN_ID в .env - из интерфейса повысить права до админа нельзя.
      if (isAdminId(user.id)) return fail(res, 400,);
      if (!['default', 'premium'].includes(req.body.role)) return fail(res, 400, 'Допустимые роли: default, premium.');
      const before = roleOf(user, { id: user.id });
      userStore.setRoleOverride(user.id, req.body.role);
      changes.role = { from: before, to: req.body.role };
    }

    // Premium от администратора: бессрочно / до даты / снять. Разрешено и самому администратору (себе или другому админу):
    // лимиты Premium у админов и так включены, выдача нужна, чтобы видеть корону и экран Premium как у обычного пользователя.
    if (req.body.premium !== undefined) {
      const { mode, until } = req.body.premium || {};
      const before = publicPremium(premiumInfo(user.id));
      const result = grantPremium(user.id, mode, until === undefined ? null : Number(until));
      if (!result.ok) return fail(res, 400, result.error);
      changes.premium = { mode, until: mode === 'until' ? Number(until) : null, before: { forever: before.forever, until: before.until } };
    }

    if (!Object.keys(changes).length) return fail(res, 400, 'Нечего менять.');
    audit(req, 'user.update', user.id, changes);
    return res.json(userView(userStore.getUserById(user.id)));
  });

  /* ----------------------------------------------------------------- errors */

  router.get('/errors/meta', (req, res) => {
    res.json({ modules: errorLog.ERROR_MODULES, retentionDays: errorLog.RETENTION_DAYS, newCount: errorLog.getErrorsCount({ status: errorLog.STATUS_NEW }) });
  });

  router.get('/errors', (req, res) => {
    const { limit, offset } = page(req, 20);
    const filter = {
      module: req.query.module ? String(req.query.module) : null,
      status: ['new', 'done'].includes(req.query.status) ? req.query.status : null,
      query: req.query.q ? String(req.query.q).slice(0, 100) : null,
    };
    if (req.query.view === 'list') {
      const all = errorLog.queryErrors(filter);
      return res.json({ total: all.length, items: all.slice(offset, offset + limit).map(({ stack, ...rest }) => rest) });
    }
    const groups = errorLog.groupErrors(filter);
    return res.json({ total: groups.length, items: groups.slice(offset, offset + limit) });
  });

  router.get('/errors/group/:fp', (req, res) => {
    const latest = errorLog.getLatestInGroup(req.params.fp);
    if (!latest) return fail(res, 404, 'Группа не найдена.', 'not_found');
    const group = errorLog.groupErrors({}).find((g) => g.key === req.params.fp);
    return res.json({ latest, group });
  });

  router.post('/errors/group/:fp/status', (req, res) => {
    if (!['new', 'done'].includes(req.body.status)) return fail(res, 400, 'Статус: new или done.');
    const changed = errorLog.setGroupStatus(req.params.fp, req.body.status);
    audit(req, 'error.group.status', req.params.fp, { status: req.body.status, changed });
    return res.json({ changed });
  });

  router.delete('/errors/group/:fp', (req, res) => {
    const removed = errorLog.deleteGroup(req.params.fp);
    audit(req, 'error.group.delete', req.params.fp, { removed });
    return res.json({ removed });
  });

  router.get('/errors/:id', (req, res) => {
    const entry = errorLog.getErrorById(req.params.id);
    if (!entry) return fail(res, 404, 'Запись не найдена.', 'not_found');
    return res.json(entry);
  });

  router.post('/errors/:id/status', (req, res) => {
    if (!['new', 'done'].includes(req.body.status)) return fail(res, 400, 'Статус: new или done.');
    if (!errorLog.setErrorStatus(req.params.id, req.body.status)) return fail(res, 404, 'Запись не найдена.', 'not_found');
    audit(req, 'error.status', req.params.id, { status: req.body.status });
    return res.json({ ok: true });
  });

  router.delete('/errors/:id', (req, res) => {
    if (!errorLog.deleteError(req.params.id)) return fail(res, 404, 'Запись не найдена.', 'not_found');
    audit(req, 'error.delete', req.params.id);
    return res.json({ ok: true });
  });

  router.delete('/errors', (req, res) => {
    if (req.body?.confirm !== true) return fail(res, 400, 'Нужно подтверждение: {"confirm": true}.');
    errorLog.clearErrors();
    audit(req, 'error.clear');
    return res.json({ ok: true });
  });

  /* ------------------------------------------------------------ availability */

  router.get('/availability', (req, res) => {
    const tools = toolsBySection();
    res.json(availability.MANAGEABLE_SECTIONS.map((s) => ({
      id: s.id, label: s.label, enabled: availability.isSectionEnabled(s.id), tools: tools[s.id] || [],
    })));
  });

  // Отдельная функция (id из catalog.json). Раздел при этом не трогается: функция работает, только когда включены оба.
  router.put('/availability/tool/:toolId', (req, res) => {
    const gameFlags = require('../../utils/gameFlags');
    const tool = loadCatalog().byId.get(req.params.toolId);
    const gameId = gameFlags.isGameToolId(req.params.toolId) ? req.params.toolId : null;
    if (!gameId && (!tool || !sectionOfTool(tool))) return fail(res, 404, 'Функция не найдена.', 'not_found');
    if (typeof req.body.enabled !== 'boolean') return fail(res, 400, 'Поле enabled должно быть true или false.');
    const id = gameId || tool.id;
    availability.setToolEnabled(id, req.body.enabled);
    audit(req, 'availability.tool', id, { enabled: req.body.enabled });
    return res.json({ id, enabled: req.body.enabled });
  });

  router.put('/availability/:id', (req, res) => {
    const section = availability.MANAGEABLE_SECTIONS.find((s) => s.id === req.params.id);
    if (!section) return fail(res, 404, 'Раздел не найден.', 'not_found');
    if (typeof req.body.enabled !== 'boolean') return fail(res, 400, 'Поле enabled должно быть true или false.');
    availability.setSectionEnabled(section.id, req.body.enabled);
    audit(req, 'availability.set', section.id, { enabled: req.body.enabled });
    return res.json({ id: section.id, enabled: req.body.enabled });
  });

  /* ------------------------------------------------------------------ limits */

  router.get('/limits', async (req, res) => {
    res.json({ items: limitsStore.listLimits(), nginx: await checkNginx(), providers: convert.providersStatus() });
  });

  // Проба загрузки: принимает и выбрасывает тело запроса. Показывает, на каком размере режет nginx (413 приходит без JSON),
  // а на каком - само приложение (413 с JSON). Тело не парсится: Content-Type у пробы application/octet-stream.
  router.post('/probe', (req, res) => {
    let bytes = 0;
    req.on('data', (chunk) => { bytes += chunk.length; });
    req.on('end', () => res.json({ ok: true, bytes }));
    req.on('error', () => res.status(400).json({ error: 'probe_failed', message: 'Загрузка оборвалась.' }));
  });

  // values: { ключ: число | null }; null возвращает значение из .env.
  router.put('/limits', async (req, res) => {
    const values = req.body?.values;
    if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length) return fail(res, 400, 'Нет значений для сохранения.');

    const snapshot = Object.fromEntries(limitsStore.listLimits().map((item) => [item.key, item.overridden ? item.value : null]));
    const requiredBefore = requiredRequestMb();
    let changes;
    try {
      changes = limitsStore.setLimits(values);
    } catch (err) {
      return fail(res, 400, err.message);
    }

    // Лимиты, которые nginx не пропустит, не принимаем: пользователь увидел бы 413 от nginx без объяснений.
    const nginx = await checkNginx();
    if (nginx.readable && nginx.ok === false && nginx.requiredMb > requiredBefore) {
      limitsStore.setLimits(snapshot);
      return fail(res, 409, `nginx пропускает запрос до ${nginx.nginxMb} МБ, а для этих лимитов нужно ${nginx.requiredMb} МБ. Выполните на сервере: node src/scripts/sync-nginx-limits.js --write --reload - и повторите.`, 'nginx_mismatch');
    }

    audit(req, 'limits.set', 'limits', changes);
    return res.json({ items: limitsStore.listLimits(), nginx });
  });

  router.post('/providers/reset', (req, res) => {
    convert.resetCooldowns();
    audit(req, 'providers.reset', 'convert');
    res.json({ providers: convert.providersStatus() });
  });

  /* --------------------------------------------------------------- feedback */

  const feedbackView = (e) => ({
    id: e.id, userId: e.userId, username: e.username ? `@${e.username}` : null, name: e.firstName || `id ${e.userId}`,
    status: e.status, createdAt: e.createdAt, updatedAt: e.updatedAt, messages: e.messages,
  });

  router.get('/feedback', (req, res) => {
    const { limit, offset } = page(req, 20);
    const status = ['new', 'answered'].includes(req.query.status) ? req.query.status : null;
    const all = feedbackStore.listFeedback(status);
    res.json({ total: all.length, items: all.slice(offset, offset + limit).map(feedbackView) });
  });

  router.get('/feedback/:id', (req, res) => {
    const entry = feedbackStore.getFeedbackById(req.params.id);
    if (!entry) return fail(res, 404, 'Отзыв не найден.', 'not_found');
    return res.json(feedbackView(entry));
  });

  const replyLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, key: (req) => `fbreply:${req.auth.user.id}` });
  router.post('/feedback/:id/reply', replyLimiter, async (req, res) => {
    const entry = feedbackStore.getFeedbackById(req.params.id);
    if (!entry) return fail(res, 404, 'Отзыв не найден.', 'not_found');
    const text = String(req.body.text || '').trim().slice(0, MAX_REPLY_LENGTH);
    if (!text) return fail(res, 400, 'Ответ не может быть пустым.');

    const lastUser = [...entry.messages].reverse().find((m) => m.from === 'user');
    const body = [
      `📬 <b>Ответ на ваш отзыв #${entry.id}</b>`,
      '',
      `<blockquote>${escapeHtml(truncate(lastUser?.text || '', 300))}</blockquote>`,
      '',
      escapeHtml(text),
    ].join('\n');

    try {
      await bot.telegram.sendMessage(entry.userId, body, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '💬 Ответить', callback_data: `settings:feedback:reply:${entry.id}` }]] },
      });
    } catch (err) {
      if (err?.response?.error_code === 403) userStore.setBotBlocked(entry.userId, true);
      return fail(res, 502, `Не удалось доставить ответ (${err.description || err.message}). Возможно, пользователь еблан (заблокировал бота).`, 'send_failed');
    }

    feedbackStore.addAdminReply(entry.id, text);
    audit(req, 'feedback.reply', entry.id);
    return res.json(feedbackView(feedbackStore.getFeedbackById(entry.id)));
  });

  /* --------------------------------------------------------------- payments */

  const paymentView = (p) => ({
    id: p.id, userId: p.userId, username: p.username ? `@${p.username}` : null, name: p.name,
    method: p.method, kind: p.kind, amount: p.amount, currency: p.currency, comment: p.comment, status: p.status,
    recurring: p.recurring, threadId: p.threadId, createdAt: p.createdAt, resolvedAt: p.resolvedAt, resolvedBy: p.resolvedBy,
  });

  router.get('/payments', (req, res) => {
    const { limit, offset } = page(req, 20);
    const method = [paymentStore.METHOD_STARS, paymentStore.METHOD_BANK].includes(req.query.method) ? req.query.method : null;
    const status = [paymentStore.STATUS_PENDING, paymentStore.STATUS_APPROVED, paymentStore.STATUS_REJECTED, paymentStore.STATUS_PAID].includes(req.query.status) ? req.query.status : null;
    const { total, items } = paymentStore.listPayments({ method, status, limit, offset });
    res.json({ total, pending: paymentStore.pendingCount(), items: items.map(paymentView) });
  });

  router.get('/payments/:id', (req, res) => {
    const payment = paymentStore.getPayment(req.params.id);
    if (!payment) return fail(res, 404, 'Платёж не найден.', 'not_found');
    return res.json(paymentView(payment));
  });

  const PAYMENT_FAIL = {
    not_found: [404, 'Заявка не найдена.'],
    no_user: [409, 'Пользователь не найден в базе - Premium выдать некому.'],
    resolved: [409, 'Заявка уже обработана (возможно, другим администратором).'],
  };
  const paymentFail = (res, reason) => fail(res, ...(PAYMENT_FAIL[reason] || [400, 'Не удалось обработать заявку.']), reason);

  const paymentLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, key: (req) => `payadmin:${req.auth.user.id}` });

  router.post('/payments/:id/approve', paymentLimiter, async (req, res) => {
    const result = await paymentFlow.approveBankPayment(bot.telegram, req.params.id, req.auth.user.id);
    if (!result.ok) return paymentFail(res, result.reason);
    audit(req, 'payment.approve', result.payment.id, { userId: result.payment.userId, until: result.until });
    return res.json({ ...paymentView(result.payment), delivered: result.delivered });
  });

  router.post('/payments/:id/reject', paymentLimiter, async (req, res) => {
    const result = await paymentFlow.rejectBankPayment(bot.telegram, req.params.id, req.auth.user.id);
    if (!result.ok) return paymentFail(res, result.reason);
    audit(req, 'payment.reject', result.payment.id, { userId: result.payment.userId });
    return res.json({ ...paymentView(result.payment), delivered: result.delivered });
  });

  // Личное сообщение пользователю по платежу (в чат бота). Дальше он отвечает кнопкой - ответ приходит как новый отзыв.
  router.post('/payments/:id/message', paymentLimiter, async (req, res) => {
    const payment = paymentStore.getPayment(req.params.id);
    if (!payment) return fail(res, 404, 'Платёж не найден.', 'not_found');
    const text = String(req.body.text || '').trim().slice(0, MAX_REPLY_LENGTH);
    if (!text) return fail(res, 400, 'Сообщение не может быть пустым.');

    try {
      await paymentFlow.messageUser(bot.telegram, payment, text);
    } catch (err) {
      return fail(res, 502, `Не удалось доставить сообщение (${err.description || err.message}). Возможно, пользователь еблан (заблокировал бота).`, 'send_failed');
    }
    audit(req, 'payment.message', payment.id, { userId: payment.userId });
    return res.json(paymentView(paymentStore.getPayment(payment.id)));
  });

  /* -------------------------------------------------------------- broadcast */

  router.get('/broadcast', (req, res) => {
    res.json({ audiences: broadcast.audienceCounts(), status: broadcast.status() });
  });

  router.post('/broadcast', (req, res) => {
    const text = String(req.body.text || '').trim();
    const audience = String(req.body.audience || 'all');
    if (!text) return fail(res, 400, 'Введите текст рассылки.');
    if (text.length > MAX_BROADCAST_LENGTH) return fail(res, 400, `Текст длиннее ${MAX_BROADCAST_LENGTH} символов.`);
    if (!broadcast.AUDIENCES[audience]) return fail(res, 400, 'Неизвестная аудитория.');
    if (req.body.confirm !== true) return fail(res, 400, 'Нужно подтверждение рассылки.');

    if (!broadcast.start({ bot, adminId: req.auth.user.id, text, audience })) return fail(res, 409, 'Другая рассылка ещё выполняется.', 'busy');
    audit(req, 'broadcast.start', audience, { length: text.length });
    return res.status(202).json(broadcast.status());
  });

  /* ---------------------------------------------------------------- content */

  router.get('/content', (req, res) => {
    res.json(content.CONTENT_KEYS.map((key) => ({ key, label: content.CONTENT_DEFS[key].label, game: content.CONTENT_DEFS[key].gameLabel, count: content.getList(key).length })));
  });

  router.get('/content/:key', (req, res) => {
    if (!content.CONTENT_DEFS[req.params.key]) return fail(res, 404, 'Список не найден.', 'not_found');
    return res.json({ key: req.params.key, label: content.CONTENT_DEFS[req.params.key].label, items: content.getList(req.params.key) });
  });

  router.put('/content/:key', (req, res) => {
    if (!content.CONTENT_DEFS[req.params.key]) return fail(res, 404, 'Список не найден.', 'not_found');
    if (!Array.isArray(req.body.items)) return fail(res, 400, 'Поле items должно быть массивом строк.');

    const seen = new Set();
    const items = [];
    for (const raw of req.body.items) {
      if (typeof raw !== 'string') return fail(res, 400, 'Все элементы должны быть строками.');
      const value = raw.trim();
      if (!value) continue;
      if (value.length > MAX_ITEM_LENGTH) return fail(res, 400, `Элемент длиннее ${MAX_ITEM_LENGTH} символов: «${truncate(value, 30)}».`);
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(value);
    }
    if (!items.length) return fail(res, 400, 'Список не может быть пустым.');
    if (items.length > MAX_CONTENT_ITEMS) return fail(res, 400, `Слишком много элементов (максимум ${MAX_CONTENT_ITEMS}).`);

    content.setList(req.params.key, items);
    audit(req, 'content.set', req.params.key, { count: items.length });
    return res.json({ key: req.params.key, count: items.length });
  });

  /* ------------------------------------------------------------------ audit */

  router.get('/audit', (req, res) => {
    const { limit, offset } = page(req, 30);
    const rows = getDb().prepare('SELECT * FROM admin_audit ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset);
    const total = getDb().prepare('SELECT COUNT(*) AS n FROM admin_audit').get().n;
    res.json({
      total,
      items: rows.map((r) => ({ id: r.id, adminId: r.admin_id, action: r.action, target: r.target, details: r.details ? JSON.parse(r.details) : null, at: r.at })),
    });
  });

  return router;
}

module.exports = { createAdminRouter };
