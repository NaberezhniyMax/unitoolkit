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

/**
 * Запоминает файл, который пользователь прислал БЕЗ выбора инструмента (после
 * автоопределения вложения). Когда пользователь затем выберет операцию в
 * подсказанном разделе, файл переиспользуется — просить прислать его заново не нужно.
 */
function setPendingAttachment(ctx, data) {
  ensureToolkitSession(ctx);
  ctx.session.pendingAttachment = { ...data, savedAt: Date.now() };
}

function getPendingAttachment(ctx) {
  ensureToolkitSession(ctx);
  return ctx.session.pendingAttachment || null;
}

function clearPendingAttachment(ctx) {
  ensureToolkitSession(ctx);
  ctx.session.pendingAttachment = null;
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
};
