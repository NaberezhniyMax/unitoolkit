const { getDb } = require('../utils/db');
const { trackUser } = require('../utils/userStore');
const { extendPremium, SUBSCRIPTION_DAYS } = require('../utils/premium');
const { getConfig } = require('./config');
const { getPayment } = require('../utils/paymentStore');
const { notifyAdminsNewPayment } = require('../utils/paymentFlow');

// Оплата Telegram Stars (валюта XTR): токен платёжного провайдера не нужен.
//   Premium - ПОДПИСКА: Telegram сам списывает Stars раз в 30 дней (subscription_period = 2592000, другое значение не допускается),
//             каждое списание приходит боту как successful_payment (is_recurring = true).
//   Донат   - разовый платёж на выбранную сумму.
// Пользователь отменяет подписку в самом Telegram; бот отмену не получает - подписка просто не продлится.
const SUBSCRIPTION_PERIOD_SEC = SUBSCRIPTION_DAYS * 24 * 60 * 60;
const DONATE_MIN = 1;
const DONATE_MAX = 10000;

const PAYLOAD_PREMIUM = 'premium';
const PAYLOAD_DONATE = 'donate';

async function createPremiumInvoice(bot) {
  const { premiumStars } = getConfig();
  return bot.telegram.callApi('createInvoiceLink', {
    title: 'Toolkit Premium',
    description: `Подписка на ${SUBSCRIPTION_DAYS} дней с автопродлением: увеличенные лимиты и больше баланса для игр.`,
    payload: PAYLOAD_PREMIUM,
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: `Premium, ${SUBSCRIPTION_DAYS} дней`, amount: premiumStars }],
    subscription_period: SUBSCRIPTION_PERIOD_SEC,
  });
}

function validDonateAmount(value) {
  const amount = Number(value);
  return Number.isInteger(amount) && amount >= DONATE_MIN && amount <= DONATE_MAX ? amount : null;
}

async function createDonateInvoice(bot, amount) {
  return bot.telegram.callApi('createInvoiceLink', {
    title: 'Поддержать разработчика',
    description: 'Добровольное пожертвование на развитие Toolkit. Спасибо!',
    payload: PAYLOAD_DONATE,
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: 'Пожертвование', amount }],
  });
}

/** Проверка перед списанием: на неё нужно ответить за 10 секунд, иначе платёж отменится. */
function checkPreCheckout(query) {
  if (query.currency !== 'XTR') return 'Оплата поддерживается только в Telegram Stars.';
  if (query.invoice_payload === PAYLOAD_PREMIUM) {
    return query.total_amount === getConfig().premiumStars ? null : 'Цена Premium изменилась. Откройте оформление в приложении заново.';
  }
  if (query.invoice_payload === PAYLOAD_DONATE) {
    return validDonateAmount(query.total_amount) ? null : 'Недопустимая сумма.';
  }
  return 'Неизвестный товар.';
}

const fmtDate = (ms) => new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * Записывает платёж и применяет его. Идемпотентно: charge_id уникален, повторная доставка
 * того же апдейта ничего не начислит. Возвращает { text, id } (текст для пользователя и id записи)
 * или null, если платёж уже учтён.
 */
function applyPayment(userId, payment, now = Date.now()) {
  const db = getDb();
  const kind = payment.invoice_payload === PAYLOAD_PREMIUM ? 'premium' : 'donate';

  return db.transaction(() => {
    const inserted = db.prepare(`
      INSERT OR IGNORE INTO payments (charge_id, user_id, kind, amount, currency, payload, recurring, created_at, method, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'stars', 'paid')
    `).run(payment.telegram_payment_charge_id, userId, kind, payment.total_amount, payment.currency, payment.invoice_payload, payment.is_recurring ? 1 : 0, now);
    if (!inserted.changes) return null;

    const id = Number(inserted.lastInsertRowid);
    if (kind === 'premium') {
      const expiresMs = payment.subscription_expiration_date ? payment.subscription_expiration_date * 1000 : NaN;
      const until = extendPremium(userId, expiresMs, now);
      return {
        id,
        text: payment.is_recurring && !payment.is_first_recurring
          ? `✅ Premium продлён до ${fmtDate(until)}. Спасибо, что остаётесь с нами!`
          : `✅ Premium активирован до ${fmtDate(until)}. Лимиты и баланс уже увеличены.`,
      };
    }
    return { id, text: `💜 Спасибо за поддержку! Получено ${payment.total_amount} ⭐.` };
  })();
}

/** Подключает обработку платежей. Вызывать ДО остальных middleware: ответ на pre_checkout срочный. */
function registerPayments(bot) {
  bot.on('pre_checkout_query', async (ctx) => {
    const reason = checkPreCheckout(ctx.preCheckoutQuery);
    try {
      await ctx.telegram.callApi('answerPreCheckoutQuery', reason
        ? { pre_checkout_query_id: ctx.preCheckoutQuery.id, ok: false, error_message: reason }
        : { pre_checkout_query_id: ctx.preCheckoutQuery.id, ok: true });
    } catch (err) {
      console.error('answerPreCheckoutQuery:', err);
    }
  });

  bot.on('message', async (ctx, next) => {
    const payment = ctx.message?.successful_payment;
    if (!payment) return next();

    trackUser(ctx.from); // строка пользователя должна существовать, иначе срок Premium некуда записать
    const applied = applyPayment(ctx.from.id, payment);
    if (applied) {
      await ctx.reply(applied.text).catch(() => {});
      // Администраторам - уведомление с кнопкой «Написать» (автопродления - без звука). Сбой не должен ломать обработку платежа.
      notifyAdminsNewPayment(ctx.telegram, getPayment(applied.id), { silent: Boolean(payment.is_recurring && !payment.is_first_recurring) })
        .catch((err) => console.error('Уведомление об оплате:', err.message));
    }
    return undefined;
  });
}

module.exports = {
  registerPayments, createPremiumInvoice, createDonateInvoice, validDonateAmount, checkPreCheckout, applyPayment,
  DONATE_MIN, DONATE_MAX,
};
