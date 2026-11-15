// ADMIN_ID в .env может содержать несколько Telegram ID через запятую или пробел:
//   ADMIN_ID=123456789,987654321
function getAdminIds() {
  return String(process.env.ADMIN_ID || '')
    .split(/[\s,;]+/)
    .map((id) => id.trim())
    .filter((id) => /^\d+$/.test(id));
}

function isAdminId(userId) {
  if (userId === undefined || userId === null) return false;
  return getAdminIds().includes(String(userId));
}

function isAdminCtx(ctx) {
  return isAdminId(ctx?.from?.id);
}

module.exports = { getAdminIds, isAdminId, isAdminCtx };
