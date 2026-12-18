const fs = require('fs/promises');
const path = require('path');
const express = require('express');
const { rateLimit } = require('../rateLimit');
const { loadCatalog, isToolEnabled } = require('../catalog');
const { trackUser } = require('../../utils/userStore');
const { touchActivity } = require('../../utils/economyStore');
const tasks = require('../tasks');
const { getConfig } = require('../config');
const { stripMarkdown } = require('../headless');

// «Получающие» инструменты (случайный котик, факт, отмазка, Anycrap): без входных данных, результат готов сразу.
// Mini App запускает их при входе в инструмент. Чтобы это нельзя было превратить во флуд:
//   - клиент в рамках одного запуска приложения повторно не запрашивает (показывает прежний результат);
//   - здесь общий лимит запусков в минуту на пользователя + пауза между запусками одного инструмента;
//     если пауза ещё не прошла, возвращается последний результат (reused: true), а не ошибка.
const COOLDOWN_MS = 4000;
const WAIT_MS = 30 * 1000;
const POLL_MS = 250;

const fail = (res, status, message, code = 'bad_request') => res.status(status).json({ error: code, message });
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Текстовый результат дублируем файлом .txt (метка synthetic), чтобы его можно было скачать и отправить в чат файлом. */
async function attachTextFile(row, tool) {
  const result = JSON.parse(row.result || 'null');
  if (!result || (result.files || []).length || !(result.texts || []).length) return;
  const text = result.texts.map((t) => (t.markdown ? stripMarkdown(t.text) : t.text)).join('\n\n').trim();
  if (!text) return;
  const outDir = path.join(row.work_dir, 'out');
  const name = `${tool.id}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.txt`;
  const file = path.join(outDir, name);
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(file, `${text}\n`, 'utf8');
  result.files = [{ name, size: Buffer.byteLength(text) + 1, path: file, as: null, synthetic: true }];
  tasks.patchTask(row.id, { result: JSON.stringify(result) });
}

function createInstantRouter() {
  const router = express.Router();
  const lastRun = new Map(); // `${userId}:${toolId}` -> { at, taskId }

  const limiter = rateLimit({ windowMs: 60 * 1000, max: 15, key: (req) => `instant:${req.auth.user.id}`, message: 'Слишком часто. Подождите немного.' });

  router.post('/:toolId', limiter, async (req, res) => {
    const { user } = req.auth;
    const tool = loadCatalog().byId.get(String(req.params.toolId));
    if (!tool || !tool.instant || tool.runner !== 'server') return fail(res, 404, 'Инструмент не найден.', 'not_found');
    if (!req.auth.isAdmin && !isToolEnabled(tool)) return fail(res, 403, 'Раздел временно отключён администратором.', 'disabled');

    const key = `${user.id}:${tool.id}`;
    const prev = lastRun.get(key);
    if (prev && Date.now() - prev.at < COOLDOWN_MS) {
      const row = tasks.getTaskRow(prev.taskId);
      if (row && row.user_id === user.id) return res.json({ task: tasks.serialize(row), reused: true });
    }

    if (tasks.countActive(user.id) >= getConfig().maxActivePerUser) {
      return fail(res, 429, 'Слишком много активных задач. Дождитесь завершения.', 'busy');
    }

    try {
      trackUser(user);
      touchActivity(user.id);
      const id = tasks.createTask({ user, tool, uploads: [], params: {}, text: '', url: '' });
      lastRun.set(key, { at: Date.now(), taskId: id });
      tasks.enqueue(id);

      // Ждём результат, чтобы клиенту хватило одного запроса; если инструмент затянулся, отдаём задачу в работе.
      const deadline = Date.now() + WAIT_MS;
      let row = tasks.getTaskRow(id);
      while (row && tasks.ACTIVE.includes(row.status) && Date.now() < deadline) {
        // eslint-disable-next-line no-await-in-loop
        await sleep(POLL_MS);
        row = tasks.getTaskRow(id);
      }
      if (row && row.status === 'completed') {
        try { await attachTextFile(row, tool); row = tasks.getTaskRow(id); } catch (err) { console.error('instant text file error:', err.message); }
      }
      return res.status(row && tasks.ACTIVE.includes(row.status) ? 202 : 200).json({ task: tasks.serialize(row), reused: false });
    } catch (err) {
      console.error('instant tool error:', err);
      return fail(res, 500, 'Не удалось выполнить. Попробуйте ещё раз.', 'server_error');
    }
  });

  return router;
}

module.exports = { createInstantRouter };
