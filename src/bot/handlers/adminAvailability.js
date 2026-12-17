const { Markup } = require('telegraf');
const { MANAGEABLE_SECTIONS, isSectionEnabled, toggleToolId } = require('../../utils/toolAvailability');
const { toolsBySection } = require('../../web/catalog');
const { escapeHtml } = require('../../utils/textFormat');
const { render, pageCount, clampPage, pagerRow } = require('./adminUi');

// Доступность отдельных функций раздела (Admin Panel → Доступность → «⚙»). Переключатель самого раздела -
// в adminHandler/adminKeyboard; здесь список функций выбранного раздела с постраничной навигацией.

const TOOLS_PER_PAGE = 8;

async function showSectionTools(ctx, sectionId, requestedPage = 0) {
  const section = MANAGEABLE_SECTIONS.find((s) => s.id === sectionId);
  const tools = toolsBySection()[sectionId] || [];
  if (!section) {
    await render(ctx, '⚠️ Раздел не найден.', Markup.inlineKeyboard([[Markup.button.callback('⬅ Назад', 'admin:availability')]]));
    return;
  }

  const page = clampPage(requestedPage, tools.length, TOOLS_PER_PAGE);
  const slice = tools.slice(page * TOOLS_PER_PAGE, (page + 1) * TOOLS_PER_PAGE);
  const off = tools.filter((t) => !t.enabled).length;

  const text = [
    `🎛 <b>${escapeHtml(section.label)}</b> · функции`,
    '',
    `Раздел: <b>${isSectionEnabled(sectionId) ? 'включён' : 'отключён'}</b> · функций: ${tools.length}${off ? `, отключено ${off}` : ''} · стр. ${page + 1}/${pageCount(tools.length, TOOLS_PER_PAGE)}`,
    '',
    'Нажмите на функцию, чтобы включить или отключить её для всех пользователей. Работает, только если включены и она, и раздел. Вам, как администратору, доступно всё.',
  ].join('\n');

  const rows = slice.map((t) => [Markup.button.callback(`${t.enabled ? '✅' : '⛔'} ${t.name}`, `admin:avail:tool:${t.id}:${sectionId}:${page}`)]);
  const pager = pagerRow(`admin:avail:p:${sectionId}`, page, tools.length, TOOLS_PER_PAGE);
  if (pager.length) rows.push(pager);
  rows.push([Markup.button.callback('⬅ К разделам', 'admin:availability')]);

  await render(ctx, text, Markup.inlineKeyboard(rows));
}

function register(bot, guarded) {
  bot.action(/^admin:avail:sec:(\w+)$/, guarded((ctx) => showSectionTools(ctx, ctx.match[1], 0)));
  bot.action(/^admin:avail:p:(\w+):(\d+)$/, guarded((ctx) => showSectionTools(ctx, ctx.match[1], Number(ctx.match[2]))));
  // id игр содержит двоеточие (games:poker): \w+ его не пропускал, и кнопки раздела «Игры» молча ничего не делали.
  bot.action(/^admin:avail:tool:([\w:]+):(\w+):(\d+)$/, guarded(async (ctx) => {
    const [, toolId, sectionId, page] = ctx.match;
    const known = (toolsBySection()[sectionId] || []).some((t) => t.id === toolId);
    if (known) toggleToolId(toolId);
    await showSectionTools(ctx, sectionId, Number(page));
  }));
}

module.exports = { register };
