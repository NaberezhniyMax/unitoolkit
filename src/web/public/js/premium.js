import { api } from './api.js';
import { state } from './state.js';
import { $, $$, esc, ic, fmtNum, crownHtml, adminBadgeHtml, copyText } from './util.js';
import { pushScreen, refreshMain, toast, navigate, confirmSheet } from './ui.js';
import { haptic, openInvoice } from './tg.js';
import { openExternal } from './links.js';
import { reloadMe } from './profile.js';

/* Экраны «Premium» (оплата Telegram Stars или переводом на банку + гайд) и «Поддержать проект» (донат).
   Цены, лимиты и суммы приходят с сервера: клиент их не определяет. */

const fmtDate = (ms) => new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const hours = (n) => (Number.isInteger(n) ? n : n.toFixed(1));

/** Открывает окно оплаты Telegram. Возвращает 'paid' | 'cancelled' | 'failed' | 'pending' | 'unavailable'. */
function pay(link) {
  return new Promise((resolve) => {
    if (!openInvoice(link, resolve)) resolve('unavailable');
  });
}

/** После оплаты бот обрабатывает платёж за секунды: ждём, пока подписка появится в профиле. */
async function waitForPremium() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    await reloadMe();
    if (state.me?.premium?.active) return true;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
  }
  return false;
}

/* ---------------------------------------------------------------- Premium */

export function openPremium() {
  return navigate(() => pushScreen('Premium', renderPremium));
}

function statusHtml(info) {
  if (info.active && info.forever) {
    return `<div class="prem-status on">${crownHtml('big')}<div><b>Premium активен</b><small>Выдан администратором бессрочно.</small></div></div>`;
  }
  if (info.active && info.manual && info.until) {
    return `<div class="prem-status on">${crownHtml('big')}<div><b>Premium активен</b><small>Выдан администратором до ${fmtDate(info.until)}. Автопродления нет - продлить можно оплатой.</small></div></div>`;
  }
  if (info.active && info.until) {
    return `<div class="prem-status on">${crownHtml('big')}<div><b>Premium активен</b><small>Оплачен до ${fmtDate(info.until)}. Подписка Stars продлевается автоматически.</small></div></div>`;
  }
  if (info.active) {
    return `<div class="prem-status on">${crownHtml('big')}<div><b>Premium активен</b><small>Выдан администратором.</small></div></div>`;
  }
  if (info.admin) {
    return `<div class="prem-status on">${adminBadgeHtml('big')}<div><b>Вы администратор</b><small>Лимиты и баланс Premium включены по роли, покупать не нужно. Выдать Premium себе (или другому) можно в панели администратора: Пользователи.</small></div></div>`;
  }
  return `<div class="prem-status">${ic('crown')}<div><b>Premium не подключён</b><small>На ${info.price.days} дней, оплата Telegram Stars или переводом на банку.</small></div></div>`;
}

function renderPremium(content) {
  content.innerHTML = '<div class="center-box" style="min-height:30vh"><div class="spinner"></div></div>';

  api.premium.info().then((info) => {
    if (!content.isConnected) return;
    const d = info.limits.default;
    const p = info.limits.premium;
    // Платить нужно тем, у кого нет бессрочной выдачи и кто не администратор без выдачи.
    const canBuy = !info.forever && !(info.admin && !info.active);
    const buy = info.active && info.until ? 'Продлить сейчас' : `Оформить за ${fmtNum(info.price.stars)} ⭐ / ${info.price.days} дней`;
    const bank = info.bank;
    const bankSmall = bank?.pending
      ? `⏳ Заявка #${bank.pending.id} на проверке`
      : `${fmtNum(bank?.amount)} ${esc(bank?.currency || '')} · перевод вручную, Premium выдаёт администратор`;

    content.innerHTML = `
      ${statusHtml(info)}

      <div class="card">
        <h3>Что даёт Premium</h3>
        <div class="profile-detail">
          <div class="row-item"><span class="lab">Размер файла</span><span class="val">${d.maxUploadMb} → <b>${p.maxUploadMb} МБ</b></span></div>
          <div class="row-item"><span class="lab">Файлов за раз</span><span class="val">до ${d.maxFiles} → <b>до ${p.maxFiles}</b></span></div>
          <div class="row-item"><span class="lab">Хранение результатов</span><span class="val">${d.storageMinutes} → <b>${p.storageMinutes} мин</b></span></div>
          <div class="row-item"><span class="lab">Баланс для игр</span><span class="val">+${fmtNum(d.accrualAmount)} → <b>+${fmtNum(p.accrualAmount)}</b></span></div>
          <div class="row-item"><span class="lab">Как часто начисляется</span><span class="val">каждые ${hours(p.accrualHours)} ч</span></div>
          <div class="row-item"><span class="lab">Значок</span><span class="val">${crownHtml()} на главном экране</span></div>
        </div>
      </div>

      ${canBuy ? `
        <h2>Способ оплаты</h2>
        <div class="pm-list">
          <button class="li pm-item stars" id="prem-stars" ${info.payAvailable ? '' : 'disabled'}>
            <span class="pm-ico">⭐</span>
            <span class="gr"><b>Telegram Stars</b><small>${esc(buy)} · включается сразу</small></span>${ic('next')}
          </button>
          ${bank ? `
          <button class="li pm-item bank" id="prem-bank">
            <span class="pm-ico">🏦</span>
            <span class="gr"><b>На банку</b><small>${bankSmall}</small></span>${ic('next')}
          </button>` : ''}
        </div>` : ''}
      ${info.admin && info.bankMissing ? `<div class="banner info">${ic('info')}<span>Администратору: способ «На банку» скрыт, потому что в .env не задана BANK_JAR_URL (ссылка на банку, https://send.monobank.ua/jar/...). После правки .env перезапустите бота.</span></div>` : ''}
      <button class="btn alt" id="prem-refresh">${ic('retry')}Обновить статус</button>

      <div class="card" id="prem-guide">
        <h3>Как оплатить Stars и подключить подписку</h3>
        <ol class="guide">
          <li><b>Подготовьте Telegram Stars (⭐).</b> Купить можно в настройках Telegram в разделе «Мои звёзды» - или прямо в окне оплаты, если звёзд не хватает.</li>
          <li><b>Выберите «Telegram Stars».</b> Откроется окно оплаты Telegram: проверьте сумму и подтвердите. Привязывать банковскую карту к боту не нужно - платёж проходит через ваш баланс Stars.</li>
          <li><b>Premium включится сразу</b> - обычно через несколько секунд. Корона появится рядом с логотипом на главном экране.</li>
          <li><b>Подписка продлевается сама</b> раз в ${info.price.days} дней, если на балансе Stars хватает. Если звёзд не хватит, Premium просто закончится по сроку.</li>
          <li><b>Отключить автопродление:</b> настройки Telegram → «Мои звёзды» → «Подписки» → Toolkit → «Отменить». Premium останется до конца оплаченного периода.</li>
          <li><b>Не пришёл Premium?</b> Нажмите «Обновить статус». Если не помогло, напишите в боте: Настройки → Feedback.</li>
        </ol>
        <p class="note">Названия пунктов меню могут отличаться в зависимости от версии Telegram. Оплата Stars и возвраты проходят через Telegram. Оплата на банку - отдельный способ, он описан на его экране.</p>
      </div>`;

    const starsBtn = $('#prem-stars', content);
    if (starsBtn) {
      starsBtn.onclick = async () => {
        starsBtn.disabled = true;
        try {
          const { link } = await api.premium.invoice();
          const status = await pay(link);
          if (status === 'unavailable') toast('Оплата доступна только внутри Telegram.');
          else if (status === 'paid') {
            haptic('success');
            toast('Оплачено! Включаю Premium...');
            const ok = await waitForPremium();
            toast(ok ? 'Premium активирован 👑' : 'Платёж получен, статус обновится через минуту.');
            if (content.isConnected) renderPremium(content);
            if (state.tab === 'home' || state.tab === 'profile') refreshMain();
          } else if (status === 'failed') toast('Оплата не прошла.');
        } catch (err) {
          toast(err.message);
        } finally {
          starsBtn.disabled = false;
        }
      };
    }

    const bankBtn = $('#prem-bank', content);
    if (bankBtn) bankBtn.onclick = () => pushScreen('Оплата на банку', renderBank);


    $('#prem-refresh', content).onclick = async () => {
      await reloadMe();
      renderPremium(content);
    };
  }).catch((err) => {
    if (!content.isConnected) return;
    content.innerHTML = `<div class="banner err">${ic('error')}<span>${esc(err.message)}</span></div>`;
  });
}

/* ------------------------------------------------------------ Оплата на банку */

const copyRow = (label, value, id) => `
  <div class="copy-row">
    <span class="txt"><small>${esc(label)}</small><b>${esc(value)}</b></span>
    <button class="btn small alt" data-copy="${id}" aria-label="Скопировать">${ic('copy')}</button>
  </div>`;

function renderBank(content) {
  content.innerHTML = '<div class="center-box" style="min-height:30vh"><div class="spinner"></div></div>';

  api.premium.info().then((info) => {
    if (!content.isConnected) return;
    const bank = info.bank;
    if (!bank) {
      content.innerHTML = `<div class="banner info">${ic('info')}<span>Оплата на банку сейчас не настроена.</span></div>`;
      return;
    }
    const amountText = `${bank.amount} ${bank.currency}`;

    content.innerHTML = `
      ${bank.pending ? `
        <div class="banner info">${ic('info')}<span><b>Заявка #${bank.pending.id} отправлена.</b> Ожидайте выдачи: администратор проверит перевод и выдаст Premium вручную - бот пришлёт сообщение, когда это произойдёт. Это не мгновенно.</span></div>` : ''}

      <div class="card">
        <h3>${ic('bank')} Реквизиты перевода</h3>
        ${copyRow('Сумма', amountText, 'amount')}
        ${copyRow('Комментарий к переводу', bank.comment, 'comment')}
        <button class="btn" id="bank-open">${ic('ext')}Открыть банку</button>
        <p class="note">Сумму и комментарий нужно указать точно: по комментарию администратор находит ваш платёж. Если банка не заполнила их сама, вставьте скопированные значения.</p>
      </div>

      ${bank.pending ? '' : '<button class="btn" id="bank-paid">Я оплатил(а)</button>'}
      <button class="btn alt" id="bank-refresh">${ic('retry')}Обновить статус</button>

      <div class="card">
        <h3>Как это работает</h3>
        <ol class="steps">
          <li><span>Нажмите <b>«Открыть банку»</b> и переведите ровно <b>${esc(amountText)}</b>.</span></li>
          <li><span>В комментарии к переводу укажите <b>${esc(bank.comment)}</b> (кнопка копирования выше).</span></li>
          <li><span>Вернитесь сюда и нажмите <b>«Я оплатил(а)»</b> - заявка уйдёт администраторам в бот.</span></li>
          <li><span><b>Ожидайте выдачи.</b> Premium выдаётся администрацией <b>вручную</b> после сверки перевода, поэтому это занимает время, в отличие от Stars. Когда его выдадут, бот пришлёт сообщение, а у логотипа появится корона.</span></li>
          <li><span>Если сумма или комментарий не совпали, администратор может написать вам в бот с вопросом или отклонить заявку - на его сообщение можно ответить кнопкой прямо в чате.</span></li>
        </ol>
        <p class="note">Premium по этому способу действует ${info.price.days} дней без автопродления: чтобы продлить, переведите ещё раз. Перевод на банку добровольный, возврат решает администрация.</p>
      </div>`;

    $$('[data-copy]', content).forEach((btn) => {
      btn.onclick = () => {
        copyText(btn.dataset.copy === 'amount' ? String(bank.amount) : bank.comment);
        haptic('light');
        toast('Скопировано');
      };
    });
    $('#bank-open', content).onclick = () => openExternal(bank.url);
    $('#bank-refresh', content).onclick = () => renderBank(content);

    const paid = $('#bank-paid', content);
    if (paid) {
      paid.onclick = async () => {
        const yes = await confirmSheet({
          title: 'Вы уже перевели деньги?',
          text: `Заявка уйдёт администраторам: они сверят перевод ${amountText} с комментарием «${bank.comment}» и выдадут Premium вручную.`,
          confirmLabel: 'Да, я оплатил(а)',
        });
        if (!yes) return;
        paid.disabled = true;
        try {
          await api.premium.bankClaim();
          haptic('success');
          toast('Заявка отправлена. Ожидайте выдачи.');
          if (content.isConnected) renderBank(content);
        } catch (err) {
          toast(err.message);
          paid.disabled = false;
        }
      };
    }
  }).catch((err) => {
    if (!content.isConnected) return;
    content.innerHTML = `<div class="banner err">${ic('error')}<span>${esc(err.message)}</span></div>`;
  });
}

/* ------------------------------------------------------------------ Донат */

export function openDonate() {
  return navigate(() => pushScreen('Поддержать проект', renderDonate));
}

function renderDonate(content) {
  content.innerHTML = '<div class="center-box" style="min-height:30vh"><div class="spinner"></div></div>';

  api.donate.info().then((info) => {
    if (!content.isConnected) return;
    let amount = info.amounts[1] || info.amounts[0] || 100;

    content.innerHTML = `
      <div class="card">
        <h3>${ic('heart')} Поддержать разработчика</h3>
        <p>Unitoolkit делает один человек. Если проект вам полезен, можно отправить пожертвование - оно пойдёт на сервер и развитие. Это добровольно и ничего не открывает: функции Premium оформляются отдельно.</p>
      </div>

      ${info.starsAvailable ? `
        <div class="card">
          <h3>Telegram Stars</h3>
          <div class="opts" id="don-amounts">
            ${info.amounts.map((a) => `<button class="ch" data-amount="${a}" aria-pressed="${a === amount}">${fmtNum(a)} ⭐</button>`).join('')}
          </div>
          <div class="field">
            <span class="lab">Своя сумма (от ${info.min} до ${fmtNum(info.max)} ⭐)</span>
            <input type="number" id="don-custom" inputmode="numeric" min="${info.min}" max="${info.max}" step="1" placeholder="Например, 20">
          </div>
          <button class="btn" id="don-send">${ic('heart')}Отправить <span id="don-label">${fmtNum(amount)}</span> ⭐</button>
        </div>` : ''}

      ${info.links.length ? `
        <h2>Другие способы</h2>
        <div class="list">
          ${info.links.map((l, i) => `<button class="li" data-donate-link="${i}">${ic('heart')}<span class="gr"><b>${esc(l.title)}</b><small>Откроется во внешнем браузере</small></span>${ic('ext')}</button>`).join('')}
        </div>` : ''}

      ${!info.starsAvailable && !info.links.length ? '<div class="banner info">' + ic('info') + '<span>Способы доната пока не настроены.</span></div>' : ''}`;

    const label = $('#don-label', content);
    const custom = $('#don-custom', content);
    const setAmount = (value) => { amount = value; if (label) label.textContent = fmtNum(value); };

    $$('[data-amount]', content).forEach((button) => {
      button.onclick = () => {
        $$('[data-amount]', content).forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
        if (custom) custom.value = '';
        setAmount(Number(button.dataset.amount));
        haptic('light');
      };
    });
    if (custom) {
      custom.oninput = () => {
        const value = Number(custom.value);
        if (Number.isInteger(value) && value >= info.min && value <= info.max) {
          $$('[data-amount]', content).forEach((b) => b.setAttribute('aria-pressed', 'false'));
          setAmount(value);
        }
      };
    }

    const send = $('#don-send', content);
    if (send) {
      send.onclick = async () => {
        if (!Number.isInteger(amount) || amount < info.min || amount > info.max) return toast(`Сумма - от ${info.min} до ${fmtNum(info.max)} ⭐.`);
        send.disabled = true;
        try {
          const { link } = await api.donate.invoice(amount);
          const status = await pay(link);
          if (status === 'unavailable') toast('Оплата доступна только внутри Telegram.');
          else if (status === 'paid') { haptic('success'); toast('Спасибо за поддержку! 💜'); } else if (status === 'failed') toast('Оплата не прошла.');
        } catch (err) {
          toast(err.message);
        } finally {
          send.disabled = false;
        }
        return undefined;
      };
    }
    $$('[data-donate-link]', content).forEach((button) => { button.onclick = () => openExternal(info.links[Number(button.dataset.donateLink)].url); });
  }).catch((err) => {
    if (!content.isConnected) return;
    content.innerHTML = `<div class="banner err">${ic('error')}<span>${esc(err.message)}</span></div>`;
  });
}
