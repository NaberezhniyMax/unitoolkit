const { Markup } = require('telegraf');

/** Состояние просмотра (фильтры, страница) хранится в сессии админа и переживает перерисовку экрана. */
function getViewState(ctx, key, defaults) {
  if (!ctx.session) ctx.session = {};
  if (!ctx.session[key]) ctx.session[key] = { ...defaults };
  return ctx.session[key];
}

/** Из кнопки редактируем текущее сообщение, из текстового ввода - отправляем новое. */
async function render(ctx, text, extra = {}) {
  const options = { parse_mode: 'HTML', disable_web_page_preview: true, ...extra };

  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, options);
    } catch (err) {
      // Повторное нажатие на ту же кнопку даёт тот же текст - для Telegram это не ошибка.
      if (!/message is not modified/i.test(err?.description || err?.message || '')) throw err;
    }
    return;
  }

  await ctx.reply(text, options);
}

function pageCount(total, perPage) {
  return Math.max(1, Math.ceil(total / perPage));
}

function clampPage(page, total, perPage) {
  return Math.min(Math.max(0, page), pageCount(total, perPage) - 1);
}

/** Ряд кнопок "◀ 2/5 ▶" - крайние стрелки неактивны (ведут на ту же страницу). */
function pagerRow(prefix, page, total, perPage) {
  const pages = pageCount(total, perPage);
  if (pages <= 1) return [];

  return [
    Markup.button.callback('◀️', `${prefix}:${Math.max(0, page - 1)}`),
    Markup.button.callback(`${page + 1}/${pages}`, 'admin:noop'),
    Markup.button.callback('▶️', `${prefix}:${Math.min(pages - 1, page + 1)}`),
  ];
}

/** Раскладывает кнопки по рядам по perRow штук. */
function chunk(buttons, perRow) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += perRow) rows.push(buttons.slice(i, i + perRow));
  return rows;
}

module.exports = { getViewState, render, pageCount, clampPage, pagerRow, chunk };
