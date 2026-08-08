const { Markup } = require('telegraf');

function getSecurityMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔐 Set Password', 'doc:tool:setPassword')],
    [Markup.button.callback('🔓 Remove Password', 'doc:tool:removePassword')],
    [Markup.button.callback('⬅️ Back', 'documents:home')],
  ]);
}

module.exports = { getSecurityMenuKeyboard };
