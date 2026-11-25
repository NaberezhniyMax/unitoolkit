import { api } from './api.js';
import { state } from './state.js';
import { $, $$, esc, ic, fmtNum, crownHtml } from './util.js';
import { pushScreen, refreshMain, toast, navigate } from './ui.js';
import { haptic, openInvoice } from './tg.js';
import { openExternal } from './links.js';
import { reloadMe } from './profile.js';

/* Экраны «Premium» (подписка за Telegram Stars + гайд по оплате) и «Поддержать проект» (донат).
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
  if (info.active && info.until) {
    return `<div class="prem-status on">${crownHtml('big')}<div><b>Premium активен</b><small>Оплачен до ${fmtDate(info.until)}. Продлевается автоматически.</small></div></div>`;
  }
  if (info.active) {
    return `<div class="prem-status on">${crownHtml('big')}<div><b>Premium активен</b><small>Выдан администратором, без срока.</small></div></div>`;
  }
  return `<div class="prem-status">${ic('crown')}<div><b>Premium не подключён</b><small>Подписка на ${info.price.days} дней, отключить можно в любой момент.</small></div></div>`;
}

function renderPremium(content) {
  content.innerHTML = '<div class="center-box" style="min-height:30vh"><div class="spinner"></div></div>';

  api.premium.info().then((info) => {
    if (!content.isConnected) return;
    const d = info.limits.default;
    const p = info.limits.premium;
    const buy = info.active && info.until ? 'Продлить сейчас' : `Оформить за ${fmtNum(info.price.stars)} ⭐ / ${info.price.days} дней`;

    content.innerHTML = `
      ${statusHtml(info)}

      <div class="card">
        <h3>Что даёт Premium</h3>
        <div class="profile-detail">
          <div class="row-item"><span class="lab">Размер файла</span><span class="val">${d.maxUploadMb} → <b>${p.maxUploadMb} МБ</b></span></div>
          <div class="row-item"><span class="lab">Баланс для игр</span><span class="val">+${fmtNum(d.accrualAmount)} → <b>+${fmtNum(p.accrualAmount)}</b></span></div>
          <div class="row-item"><span class="lab">Как часто начисляется</span><span class="val">каждые ${hours(p.accrualHours)} ч</span></div>
          <div class="row-item"><span class="lab">Значок</span><span class="val">${crownHtml()} на главном экране</span></div>
        </div>
      </div>

      ${info.manual ? '' : `<button class="btn" id="prem-buy" ${info.payAvailable ? '' : 'disabled'}>${ic('star')}${esc(buy)}</button>`}
      <button class="btn alt" id="prem-refresh">${ic('retry')}Обновить статус</button>

      <div class="card" id="prem-guide">
        <h3>Как оплатить и подключить подписку</h3>
        <ol class="guide">
          <li><b>Подготовьте Telegram Stars (⭐).</b> Оплата идёт только ими. Купить можно в настройках Telegram в разделе «Мои звёзды» - или прямо в окне оплаты, если звёзд не хватает.</li>
          <li><b>Нажмите «Оформить».</b> Откроется окно оплаты Telegram: проверьте сумму и подтвердите. Привязывать банковскую карту к боту не нужно - платёж проходит через ваш баланс Stars.</li>
          <li><b>Premium включится сразу</b> - обычно через несколько секунд. Корона появится рядом с логотипом на главном экране.</li>
          <li><b>Подписка продлевается сама</b> раз в ${info.price.days} дней, если на балансе Stars хватает. Если звёзд не хватит, Telegram предупредит, а Premium просто закончится по сроку.</li>
          <li><b>Отключить автопродление:</b> настройки Telegram → «Мои звёзды» → «Подписки» → Toolkit → «Отменить». Premium останется до конца уже оплаченного периода.</li>
          <li><b>Не пришёл Premium?</b> Нажмите «Обновить статус». Если не помогло, напишите в боте: Настройки → Feedback.</li>
        </ol>
        <p class="note">Названия пунктов меню могут отличаться в зависимости от версии Telegram. Оплата и возвраты проходят через Telegram.</p>
      </div>`;

    const buyBtn = $('#prem-buy', content);
    if (buyBtn) {
      buyBtn.onclick = async () => {
        buyBtn.disabled = true;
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
          buyBtn.disabled = false;
        }
      };
    }
    $('#prem-refresh', content).onclick = async () => {
      await reloadMe();
      renderPremium(content);
    };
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
