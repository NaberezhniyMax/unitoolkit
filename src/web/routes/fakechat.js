const express = require('express');
const multer = require('multer');
const { signDownload, verifyDownload } = require('../auth');
const { tierOf } = require('../../utils/premium');
const { fakechatLimits } = require('../../utils/limitsStore');
const { loadCatalog, isToolEnabled } = require('../catalog');
const { rateLimit } = require('../rateLimit');
const { parseScript, serializeScript } = require('../../tools/fakechat/scriptParser');
const wallpapers = require('../../tools/fakechat/wallpaperStore');
const service = require('../../tools/fakechat/service');
const tasks = require('../tasks');
const { LANGS } = require('../../tools/fakechat/i18n');
const { logError } = require('../../utils/errorLogStore');
const billing = require('../../utils/fakechatBilling');
const economy = require('../../utils/economyStore');

const TOOL_ID = 'fakechat';
const WP_LINK_TTL_MS = 60 * 60 * 1000;

const fail = (res, status, message, code = 'bad_request') => res.status(status).json({ error: code, message });

function wallpaperUrl(id, userId) {
  const exp = Date.now() + WP_LINK_TTL_MS;
  const owner = wallpapers.isPreset(id) ? 0 : userId;
  return `/api/fakechat/wp/${id}?e=${exp}&u=${owner}&s=${signDownload(id, 'wp', owner, exp)}`;
}

/** Картинка обоев по подписанной ссылке (её открывает <img>, заголовок авторизации туда не добавить). Без authMiddleware. */
function createFakechatDownloadRouter() {
  const router = express.Router();
  router.get('/fakechat/wp/:id', (req, res) => {
    const { e, u, s } = req.query;
    const { id } = req.params;
    if (!verifyDownload(id, 'wp', u, e, s)) return res.status(403).send('Ссылка недействительна или устарела.');
    const file = wallpapers.resolvePath(Number(u), id);
    if (!file) return res.status(404).send('Обои не найдены.');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Type', 'image/jpeg');
    return res.sendFile(file, { dotfiles: 'allow' }, (err) => { if (err && !res.headersSent) res.status(404).send('Обои не найдены.'); });
  });
  return router;
}

function createFakechatRouter() {
  const router = express.Router();
  const memory = (maxMb) => multer({ storage: multer.memoryStorage(), limits: { fileSize: maxMb * 1024 * 1024, files: 1, fields: 4, fieldSize: 600 * 1024 } });
  const renderLimiters = { default: new Map(), premium: new Map() };

  // Включён ли инструмент администратором.
  router.use((req, res, next) => {
    const tool = loadCatalog().byId.get(TOOL_ID);
    if (!req.auth.isAdmin && tool && !isToolEnabled(tool)) return fail(res, 403, 'Раздел временно отключён администратором.', 'disabled');
    return next();
  });

  const limitsOf = (req) => fakechatLimits(tierOf(req.auth.user.id));

  router.get('/config', (req, res) => {
    const limits = limitsOf(req);
    res.json({
      limits: { maxMessages: limits.maxMessages, maxText: limits.maxText, maxImageMb: limits.maxImageMb, maxWallpapers: limits.maxWallpapers },
      langs: LANGS,
      pricing: billing.quote(req.auth.user.id),
    });
  });

  /* ------------------------------------------------------------ сценарий */

  router.post('/script/parse', (req, res) => {
    const limits = limitsOf(req);
    const result = parseScript(String(req.body?.script ?? '').slice(0, 200000), { maxMessages: limits.maxMessages, maxText: limits.maxText, chatType: 'private' });
    return res.json(result);
  });

  router.post('/script/serialize', (req, res) => {
    const messages = Array.isArray(req.body?.messages) ? req.body.messages.slice(0, 600) : [];
    return res.json({ script: serializeScript(messages.filter((m) => m && typeof m === 'object')) });
  });

  /* ------------------------------------------------------------ обои */

  router.get('/wallpapers', (req, res) => {
    const userId = req.auth.user.id;
    const limits = limitsOf(req);
    res.json({
      presets: wallpapers.PRESETS.map((id) => ({ id, url: wallpaperUrl(id, userId) })),
      mine: wallpapers.listForUser(userId).map((w) => ({ id: w.id, url: wallpaperUrl(w.id, userId) })),
      max: limits.maxWallpapers,
    });
  });

  router.post('/wallpapers', (req, res, next) => memory(limitsOf(req).maxImageMb).single('file')(req, res, next), async (req, res) => {
    const userId = req.auth.user.id;
    const limits = limitsOf(req);
    if (!req.file) return fail(res, 400, 'Выберите файл.');
    try {
      const saved = await wallpapers.add(userId, req.file.buffer, { maxBytes: limits.maxImageMb * 1024 * 1024, maxCount: limits.maxWallpapers });
      return res.json({ id: saved.id, url: wallpaperUrl(saved.id, userId) });
    } catch (err) {
      if (err instanceof wallpapers.WallpaperError) return fail(res, 400, err.message, 'bad_image');
      console.error('fakechat wallpaper error:', err);
      return fail(res, 500, 'Не удалось сохранить обои.', 'server_error');
    }
  });

  router.delete('/wallpapers/:id', async (req, res) => {
    if (wallpapers.isPreset(req.params.id)) return fail(res, 403, 'Встроенные обои удалить нельзя.', 'forbidden');
    const removed = await wallpapers.remove(req.auth.user.id, req.params.id);
    return removed ? res.json({ ok: true }) : fail(res, 404, 'Обои не найдены.', 'not_found');
  });

  /* ------------------------------------------------------------ рендер */

  // Лимит картинок в минуту: свой для обычных пользователей и для Premium (значения из админки).
  const renderRateLimit = (req, res, next) => {
    const tier = tierOf(req.auth.user.id);
    const limits = limitsOf(req);
    const bucket = tier === 'premium' ? renderLimiters.premium : renderLimiters.default;
    const key = `${limits.rendersPerMinute}`;
    if (!bucket.has(key)) bucket.set(key, rateLimit({ windowMs: 60 * 1000, max: limits.rendersPerMinute, key: (r) => `fakechat:${r.auth.user.id}`, message: 'Слишком много картинок. Подождите минуту.' }));
    return bucket.get(key)(req, res, next);
  };

  router.post('/render', renderRateLimit, (req, res, next) => memory(limitsOf(req).maxImageMb).single('avatar')(req, res, next), async (req, res) => {
    const user = req.auth.user;
    const limits = limitsOf(req);
    let raw;
    try { raw = JSON.parse(String(req.body?.chat || '')); } catch (err) { return fail(res, 400, 'Некорректные данные чата.'); }

    // Оплата списывается до рендера и возвращается, если картинку создать не удалось.
    const reserved = billing.reserve(user.id);
    if (!reserved.ok) {
      return res.status(402).json({
        error: 'no_funds',
        message: `Не хватает монет: нужно ${reserved.need}, на балансе ${reserved.balance}.`,
        pricing: billing.quote(user.id),
      });
    }

    try {
      const tool = loadCatalog().byId.get(TOOL_ID) || { id: TOOL_ID, name: 'Фейк-переписка' };
      const task = await tasks.createCompletedTask({
        user, tool: { id: tool.id, name: tool.name }, title: 'Фейк-переписка',
        produce: (outDir) => service.renderToDir({ userId: user.id, rawModel: raw, avatar: req.file?.buffer, limits, outDir }),
      });
      return res.json({ task, charge: reserved.charge, balance: economy.peekBalance(user.id), pricing: billing.quote(user.id) });
    } catch (err) {
      billing.refund(user.id, reserved.charge);
      if (err instanceof service.BusyError) return fail(res, 503, 'Сервер занят, повторите через несколько секунд.', 'busy');
      if (err instanceof service.ValidationError) return fail(res, err.status || 400, err.message, err.status === 403 ? 'forbidden' : 'invalid');
      if (err.code === 'too_tall') return fail(res, 422, err.message, 'too_tall');
      console.error('fakechat render error:', err);
      logError(err, { module: 'fakechat', userId: user.id });
      return fail(res, 500, 'Не удалось создать картинку. Попробуйте ещё раз.', 'render_failed');
    }
  });

  return router;
}

module.exports = { createFakechatRouter, createFakechatDownloadRouter };
