const { getAllUsers, setBotBlocked } = require('../utils/userStore');
const { isAdminId } = require('../utils/admins');

// Рассылка из админ-панели Mini App. Идёт в фоне; админ видит прогресс через /admin/broadcast/status.
// Недоставленные из-за блокировки бота (403) помечаются в списке пользователей - как и в боте.
const DELAY_MS = 40;
let state = null;
let botRef = null;

const AUDIENCES = {
  all: { label: 'Все пользователи', match: () => true },
  premium: { label: 'Только Premium', match: (u) => !isAdminId(u.id) && (u.roleOverride ? u.roleOverride === 'premium' : u.isPremium) },
  default: { label: 'Только обычные', match: (u) => !isAdminId(u.id) && (u.roleOverride ? u.roleOverride === 'default' : !u.isPremium) },
  active: { label: 'Не блокировали бота', match: (u) => !u.blockedBot },
};

function audienceCounts() {
  const users = getAllUsers();
  return Object.fromEntries(Object.entries(AUDIENCES).map(([key, a]) => [key, { label: a.label, count: users.filter(a.match).length }]));
}

async function sendWithRetry(chatId, text) {
  try {
    return await botRef.telegram.sendMessage(chatId, text);
  } catch (err) {
    const retryAfter = err?.response?.parameters?.retry_after;
    if (err?.response?.error_code === 429 && retryAfter) {
      await new Promise((resolve) => setTimeout(resolve, (retryAfter + 1) * 1000));
      return botRef.telegram.sendMessage(chatId, text);
    }
    throw err;
  }
}

function status() {
  return state ? { ...state } : null;
}

/** Запускает рассылку. Возвращает false, если уже идёт другая. */
function start({ bot, adminId, text, audience }) {
  if (state && state.status === 'running') return false;
  botRef = bot;

  const users = getAllUsers().filter((u) => (AUDIENCES[audience] || AUDIENCES.all).match(u));
  state = {
    status: 'running', audience, total: users.length, sent: 0, failed: 0, blocked: 0,
    startedAt: Date.now(), finishedAt: null, preview: text.slice(0, 80),
  };

  (async () => {
    for (const user of users) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await sendWithRetry(user.id, text);
        state.sent += 1;
        if (user.blockedBot) setBotBlocked(user.id, false);
      } catch (err) {
        state.failed += 1;
        if (err?.response?.error_code === 403) {
          if (!user.blockedBot) state.blocked += 1;
          setBotBlocked(user.id, true);
        }
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    }
    state.status = 'done';
    state.finishedAt = Date.now();
    botRef.telegram.sendMessage(adminId, `📢 Рассылка из Mini App завершена.\n\n✅ Доставлено: ${state.sent}\n❌ Не доставлено: ${state.failed}\n🚫 Новых блокировок: ${state.blocked}`).catch(() => {});
  })().catch((err) => {
    console.error('broadcast error:', err);
    if (state) { state.status = 'done'; state.finishedAt = Date.now(); }
  });

  return true;
}

module.exports = { start, status, audienceCounts, AUDIENCES };
