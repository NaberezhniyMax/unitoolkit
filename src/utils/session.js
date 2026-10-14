const DEFAULT_AUTO_DELETE_SETTINGS = {
  enabled: true,
  delaySeconds: 5,
  targets: {
    errors: true,
    warnings: true,
    success: false,
    info: false,
  },
};

function cloneAutoDeleteSettings() {
  return {
    ...DEFAULT_AUTO_DELETE_SETTINGS,
    targets: { ...DEFAULT_AUTO_DELETE_SETTINGS.targets },
  };
}

function createDefaultSession() {
  return {
    awaitingInput: null,
    profile: {
      firstSeenAt: new Date().toISOString(),
      processedFiles: 0,
      totalActions: 0,
    },
    settings: {
      autoDelete: cloneAutoDeleteSettings(),
      hiddenMainMenuItems: [],
    },
  };
}

function ensureToolkitSession(ctx) {
  if (!ctx.session) {
    ctx.session = createDefaultSession();
  }

  if (!ctx.session.profile) {
    ctx.session.profile = createDefaultSession().profile;
  }

  if (!ctx.session.settings) {
    ctx.session.settings = createDefaultSession().settings;
  }

  if (!ctx.session.settings.autoDelete) {
    ctx.session.settings.autoDelete = cloneAutoDeleteSettings();
  }

  if (!ctx.session.settings.autoDelete.targets) {
    ctx.session.settings.autoDelete.targets = { ...DEFAULT_AUTO_DELETE_SETTINGS.targets };
  }

  if (!Array.isArray(ctx.session.settings.hiddenMainMenuItems)) {
    ctx.session.settings.hiddenMainMenuItems = [];
  }

  if (typeof ctx.session.profile.processedFiles !== 'number') {
    ctx.session.profile.processedFiles = 0;
  }

  if (typeof ctx.session.profile.totalActions !== 'number') {
    ctx.session.profile.totalActions = 0;
  }
}

function trackUserAction(ctx) {
  ensureToolkitSession(ctx);
  ctx.session.profile.totalActions += 1;
}

function incrementProcessedFiles(ctx) {
  ensureToolkitSession(ctx);
  ctx.session.profile.processedFiles += 1;
}

function getUserSettings(ctx) {
  ensureToolkitSession(ctx);
  return ctx.session.settings;
}

/**
 * Помечает, что определённый инструмент ждёт от пользователя текстовое сообщение.
 * @param {import('telegraf').Context} ctx
 * @param {string} tool - имя инструмента (совпадает с ключом в реестре tools/developer/index.js)
 * @param {string} step - шаг внутри инструмента (для многошаговых сценариев, например Regex Tester)
 * @param {object} params - произвольные параметры, нужные для обработки ввода
 */
function setAwaitingInput(ctx, tool, step, params = {}) {
  ensureToolkitSession(ctx);
  ctx.session.awaitingInput = { tool, step, params };
}

function clearAwaitingInput(ctx) {
  ensureToolkitSession(ctx);
  ctx.session.awaitingInput = null;
}

function getAwaitingInput(ctx) {
  ensureToolkitSession(ctx);
  return ctx.session.awaitingInput || null;
}

// Сколько времени "ранее присланные" файл/адрес остаются доступными для переиспользования.
// Без лимита бот мог бы спустя часы неожиданно применить давно забытый файл или адрес
// к инструменту, который пользователь открыл для совсем другой задачи.
const PENDING_TTL_MS = 15 * 60 * 1000;

function isFresh(entry) {
  return Boolean(entry) && typeof entry.savedAt === 'number' && Date.now() - entry.savedAt <= PENDING_TTL_MS;
}

/**
 * Запоминает файл, который пользователь прислал БЕЗ выбора инструмента (после
 * автоопределения вложения). Когда пользователь затем выберет операцию в
 * подсказанном разделе, файл переиспользуется - просить прислать его заново не нужно.
 */
function setPendingAttachment(ctx, data) {
  ensureToolkitSession(ctx);
  ctx.session.pendingAttachment = { ...data, savedAt: Date.now() };
}

function getPendingAttachment(ctx) {
  ensureToolkitSession(ctx);
  const pending = ctx.session.pendingAttachment || null;
  if (pending && !isFresh(pending)) {
    ctx.session.pendingAttachment = null;
    return null;
  }
  return pending;
}

function clearPendingAttachment(ctx) {
  ensureToolkitSession(ctx);
  ctx.session.pendingAttachment = null;
}

/**
 * Запоминает последний IP / домен / URL, присланный пользователем (сам по себе или в
 * сетевой инструмент). В отличие от файла, адрес НЕ сбрасывается после первого
 * использования: типичный сценарий - прогнать один и тот же адрес через несколько
 * инструментов подряд (ping, whois, geoip...).
 * @param {{ type: 'ip'|'domain'|'url', value: string, host: string }} target
 */
function setPendingTarget(ctx, target) {
  ensureToolkitSession(ctx);
  ctx.session.pendingTarget = {
    type: target.type,
    value: target.value,
    host: target.host,
    ipVersion: target.ipVersion || 0,
    savedAt: Date.now(),
  };
}

function getPendingTarget(ctx) {
  ensureToolkitSession(ctx);
  const pending = ctx.session.pendingTarget || null;
  if (pending && !isFresh(pending)) {
    ctx.session.pendingTarget = null;
    return null;
  }
  return pending;
}

function clearPendingTarget(ctx) {
  ensureToolkitSession(ctx);
  ctx.session.pendingTarget = null;
}

module.exports = {
  DEFAULT_AUTO_DELETE_SETTINGS,
  createDefaultSession,
  ensureToolkitSession,
  trackUserAction,
  incrementProcessedFiles,
  getUserSettings,
  setAwaitingInput,
  clearAwaitingInput,
  getAwaitingInput,
  setPendingAttachment,
  getPendingAttachment,
  clearPendingAttachment,
  setPendingTarget,
  getPendingTarget,
  clearPendingTarget,
  PENDING_TTL_MS,
};
