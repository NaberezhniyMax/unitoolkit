const path = require('path');
const zlib = require('zlib');
const sharp = require('sharp');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const theme = require('../../web/public/fakechat/ios-theme.json');
const { img, statusText } = require('./i18n');
const { wrapText, lineStats, placeMeta, groupFlags } = require('./layout');

// Рендер iOS-варианта переписки в PNG (@napi-rs/canvas). Геометрия - в web/public/fakechat/ios-theme.json:
// тот же файл читает предпросмотр в Mini App, поэтому цифры не расходятся. Единицы - pt, итоговый масштаб theme.scale.

const FONT_DIR = path.join(__dirname, 'assets/fonts');
let fontsReady = false;
function ensureFonts() {
  if (fontsReady) return;
  // Каждое начертание - под своим именем семейства: так Skia не путает веса внутри одного семейства.
  Object.entries(FAMILY_BY_WEIGHT).forEach(([weight, family]) => {
    const file = { 400: 'Inter-Regular.otf', 500: 'Inter-Medium.otf', 600: 'Inter-SemiBold.otf', 700: 'Inter-Bold.otf' }[weight];
    GlobalFonts.registerFromPath(path.join(FONT_DIR, file), family);
  });
  GlobalFonts.registerFromPath(path.join(FONT_DIR, 'NotoColorEmoji.ttf'), 'Noto Color Emoji');
  fontsReady = true;
}

const T = theme;
const S = T.scale;
const W = T.width;
const FAMILY_BY_WEIGHT = { 400: 'Inter Regular', 500: 'Inter Medium', 600: 'Inter SemiBold', 700: 'Inter Bold' };
const FONT = (weight, size) => `${size}px "${FAMILY_BY_WEIGHT[weight] || FAMILY_BY_WEIGHT[400]}", "Noto Color Emoji", sans-serif`;
const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgba = (h, a) => { const [r, g, b] = hexToRgb(h); return `rgba(${r},${g},${b},${a})`; };

function roundRectPath(ctx, x, y, w, h, tl, tr, br, bl) {
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/** Пузырь: радиусы углов по положению в серии + хвост у последнего сообщения. Для входящих путь строится зеркально. */
function bubblePath(ctx, x, y, w, h, { out, first, last }) {
  const R = T.bubble.radius;
  const J = T.bubble.joinRadius;
  const tail = T.bubble.tail;
  ctx.save();
  if (!out) { ctx.translate(x + w / 2, 0); ctx.scale(-1, 1); ctx.translate(-(x + w / 2), 0); }
  // Построение для исходящего: правая сторона - "хвостовая".
  const tr = first ? R : J;
  ctx.beginPath();
  ctx.moveTo(x + R, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  if (last) {
    ctx.lineTo(x + w, y + h - 14);
    ctx.bezierCurveTo(x + w, y + h - 6, x + w + 1.5, y + h - 1.5, x + w + tail, y + h);
    ctx.bezierCurveTo(x + w + 1, y + h + 0.5, x + w - 5, y + h + 0.5, x + w - 9, y + h - 1);
    ctx.lineTo(x + R, y + h);
  } else {
    ctx.lineTo(x + w, y + h - J);
    ctx.arcTo(x + w, y + h, x + w - J, y + h, J);
    ctx.lineTo(x + R, y + h);
  }
  ctx.arcTo(x, y + h, x, y + h - R, R);
  ctx.lineTo(x, y + R);
  ctx.arcTo(x, y, x + R, y, R);
  ctx.closePath();
  ctx.restore();
}

/* ------------------------------------------------------------------ обои и «стекло» */

async function prepareWallpaper(buffer, widthPx, heightPx) {
  const base = buffer
    ? await sharp(buffer).resize(widthPx, heightPx, { fit: 'cover', position: 'centre' }).png().toBuffer()
    : null;
  let blurred = null;
  if (base) {
    // Размытие считаем на уменьшенной копии: в 16 раз меньше пикселей, на глаз - то же самое.
    const small = await sharp(base).resize(Math.round(widthPx / 4), Math.round(heightPx / 4)).modulate({ saturation: T.glass.saturation })
      .blur(Math.max(0.3, (T.glass.blur * S) / 4)).png().toBuffer();
    blurred = await loadImage(small);
  }
  return { image: base ? await loadImage(base) : null, blurred };
}

function glass(ctx, ctxInfo, x, y, w, h, r) {
  ctx.save();
  ctx.shadowColor = T.glass.shadow;
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  roundRectPath(ctx, x, y, w, h, r, r, r, r);
  ctx.fillStyle = T.glass.fill;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, x, y, w, h, r, r, r, r);
  ctx.clip();
  if (ctxInfo.blurred) ctx.drawImage(ctxInfo.blurred, 0, 0, W, ctxInfo.height);
  ctx.fillStyle = T.glass.fill;
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  roundRectPath(ctx, x, y, w, h, r, r, r, r);
  ctx.strokeStyle = T.glass.stroke;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/* ------------------------------------------------------------------ значки */

function drawCheck(ctx, x, y, color, double) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const one = (dx) => { ctx.beginPath(); ctx.moveTo(x + dx, y + 5.5); ctx.lineTo(x + dx + 3, y + 8.5); ctx.lineTo(x + dx + 9, y + 1.5); ctx.stroke(); };
  one(0);
  if (double) one(4.5);
  ctx.restore();
}

function drawChevron(ctx, cx, cy, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx + 3, cy - 8);
  ctx.lineTo(cx - 4, cy);
  ctx.lineTo(cx + 3, cy + 8);
  ctx.stroke();
  ctx.restore();
}

function batteryColor(phone) {
  if (phone.charging) return T.battery.charging;
  if (phone.lowPower) return T.battery.lowPower;
  if (phone.battery <= T.battery.lowAt) return T.battery.low;
  return T.battery.normal;
}

function drawStatusBar(ctx, phone) {
  const white = T.colors.statusBar;
  const baseline = 34;
  ctx.fillStyle = white;
  ctx.font = FONT(600, T.font.statusBarTime);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(phone.time, 64, baseline);
  const timeW = ctx.measureText(phone.time).width;

  if (phone.silent) { // колокольчик с косой чертой
    const bx = 64 + timeW / 2 + 12;
    ctx.save();
    ctx.strokeStyle = white;
    ctx.fillStyle = white;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(bx - 4.5, baseline + 4);
    ctx.quadraticCurveTo(bx - 4.5, baseline - 5, bx, baseline - 6);
    ctx.quadraticCurveTo(bx + 4.5, baseline - 5, bx + 4.5, baseline + 4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath(); ctx.arc(bx, baseline + 6.5, 1.8, 0, Math.PI); ctx.fill();
    ctx.strokeStyle = T.glass.fill === '' ? white : '#14121C';
    ctx.lineWidth = 3.2; ctx.beginPath(); ctx.moveTo(bx - 7, baseline - 7); ctx.lineTo(bx + 7, baseline + 8); ctx.stroke();
    ctx.strokeStyle = white; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(bx - 7, baseline - 7); ctx.lineTo(bx + 7, baseline + 8); ctx.stroke();
    ctx.restore();
  }

  // Правая часть: сигнал, сеть, батарея (справа налево).
  let x = W - 18;
  const bw = 27; const bh = 13;
  const bx = x - bw - 2;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, bx, baseline - bh / 2, bw, bh, 4, 4, 4, 4);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  roundRectPath(ctx, bx + bw + 1.5, baseline - 2.5, 1.6, 5, 0.8, 0.8, 0.8, 0.8);
  ctx.fill();
  const fillW = Math.max(2, ((bw - 3) * phone.battery) / 100);
  ctx.fillStyle = batteryColor(phone);
  roundRectPath(ctx, bx + 1.5, baseline - bh / 2 + 1.5, fillW, bh - 3, 2.6, 2.6, 2.6, 2.6);
  ctx.fill();
  ctx.fillStyle = phone.battery > 50 || phone.charging ? '#111' : '#fff';
  ctx.font = FONT(700, 10);
  ctx.textAlign = 'center';
  ctx.fillText(String(phone.battery), bx + bw / 2, baseline + 0.5);
  ctx.restore();
  x = bx - 8;

  if (phone.network === 'wifi') { // три дуги и точка
    const cx = x - 8; const cy = baseline + 5;
    ctx.save();
    ctx.strokeStyle = white;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    [3, 7, 11].forEach((rad, i) => {
      ctx.strokeStyle = i < phone.wifiBars ? white : 'rgba(255,255,255,0.3)';
      ctx.beginPath(); ctx.arc(cx, cy, rad, Math.PI * 1.25, Math.PI * 1.75); ctx.stroke();
    });
    ctx.fillStyle = white; ctx.beginPath(); ctx.arc(cx, cy - 0.5, 1.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    x = cx - 14;
  } else if (phone.network === 'mobile') {
    ctx.fillStyle = white;
    ctx.font = FONT(600, 13);
    ctx.textAlign = 'right';
    ctx.fillText(phone.mobile, x, baseline + 0.5);
    x -= ctx.measureText(phone.mobile).width + 6;
  }

  // 4 столбика сигнала
  for (let i = 3; i >= 0; i -= 1) {
    const h = 4 + i * 2.6;
    ctx.fillStyle = i < phone.signal ? white : 'rgba(255,255,255,0.3)';
    roundRectPath(ctx, x - 3.2, baseline + 6 - h, 3.2, h, 0.9, 0.9, 0.9, 0.9);
    ctx.fill();
    x -= 4.7;
  }
}

function drawAvatar(ctx, cx, cy, size, contact, photo) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, size / 2, 0, Math.PI * 2); ctx.clip();
  if (photo) ctx.drawImage(photo, cx - size / 2, cy - size / 2, size, size);
  else {
    ctx.fillStyle = contact.avatar.color;
    ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
    const letter = contact.avatar.letter || Array.from(contact.nick.trim())[0] || '?';
    ctx.fillStyle = '#fff';
    ctx.font = FONT(600, size * 0.42);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(letter).toUpperCase(), cx, cy + 0.5);
  }
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, size / 2 - 0.5, 0, Math.PI * 2);
  ctx.strokeStyle = T.glass.stroke; ctx.lineWidth = 1; ctx.stroke();
}

/* ------------------------------------------------------------------ измерение сообщений */

function makeMeasurer(ctx) {
  return (font) => (text) => { ctx.font = font; return ctx.measureText(text).width; };
}

function ellipsize(measure, text, maxW) {
  if (measure(text) <= maxW) return text;
  let t = text;
  while (t.length > 1 && measure(`${t}…`) > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function layoutMessage(ctx, model, m, flags, byId) {
  const mt = makeMeasurer(ctx);
  const msgMeasure = mt(FONT(400, T.font.message));
  const timeMeasure = mt(FONT(400, T.font.time));
  const maxBubble = Math.floor(W * T.bubble.maxWidthRatio);
  const padX = T.bubble.padX;
  const padY = T.bubble.padY;
  const maxContent = maxBubble - padX * 2;
  const lh = Math.round(T.font.message * T.font.lineHeight);
  const info = { m, flags, out: m.out };

  if (m.type === 'date') {
    const label = m.text;
    const w = mt(FONT(500, T.font.date))(label) + T.datePill.padX * 2;
    return { ...info, kind: 'date', w, h: T.font.date + T.datePill.padY * 2 };
  }
  if (m.type === 'sticker') return { ...info, kind: 'sticker', w: T.sticker.size, h: T.sticker.size + 6 };

  const edited = m.edited ? `${img(model.lang, 'edited')} ` : '';
  const metaText = `${edited}${m.time || ''}`;
  const metaW = timeMeasure(metaText) + (m.out ? 17 : 0);

  // Блок ответа
  let reply = null;
  if (m.replyTo && byId.has(m.replyTo)) {
    const target = byId.get(m.replyTo);
    const name = target.out ? model.me.nick : model.contact.nick;
    const quoteSrc = target.type === 'text' ? target.text.replace(/\s*\n\s*/g, ' ') : ({ photo: img(model.lang, 'photo'), voice: '🎤', sticker: target.emoji || '🙂' })[target.type];
    const innerMax = maxContent - T.reply.bar - T.reply.gap - T.reply.padX;
    const nameMeasure = mt(FONT(600, T.font.quote));
    const quoteMeasure = mt(FONT(400, T.font.quote));
    const nameText = ellipsize(nameMeasure, name, innerMax);
    const quoteText = ellipsize(quoteMeasure, quoteSrc, innerMax);
    const qh = Math.round(T.font.quote * 1.25);
    reply = {
      nameText, quoteText, h: T.reply.padY * 2 + qh * 2,
      w: Math.max(nameMeasure(nameText), quoteMeasure(quoteText)) + T.reply.bar + T.reply.gap + T.reply.padX, qh,
    };
  }

  const captioned = m.type === 'photo' && m.text;
  const hasText = m.type === 'text' || captioned;
  const lines = hasText ? wrapText(msgMeasure, m.text, maxContent) : [];
  const stats = hasText ? lineStats(msgMeasure, lines) : { widest: 0, last: 0 };

  let mediaW = 0; let mediaH = 0;
  if (m.type === 'photo') { mediaW = 220; mediaH = T.media.photoHeight; }
  if (m.type === 'voice') { mediaW = T.voice.width; mediaH = 40; }

  const contentMin = Math.max(stats.widest, reply ? reply.w : 0, mediaW);
  const placement = hasText
    ? placeMeta({ textWidest: contentMin, lastLine: stats.last, metaWidth: metaW, maxContentWidth: maxContent })
    : { inline: m.type === 'voice', width: Math.max(contentMin, metaW) };
  const contentW = Math.min(maxContent, Math.max(placement.width, metaW));

  let h = padY * 2;
  if (reply) h += reply.h + 4;
  if (m.type === 'photo') h += mediaH + (hasText ? 4 : 0);
  if (m.type === 'voice') h += mediaH;
  h += lines.length * lh;
  if (hasText && !placement.inline) h += 15;
  if (!hasText && m.type !== 'voice') h += 0;
  if (m.type === 'photo' && !hasText) h += 0;

  return {
    ...info, kind: m.type, lines, lh, reply, metaText, metaW, inline: placement.inline, hasText, mediaW, mediaH,
    w: contentW + padX * 2, contentW, h,
  };
}

/* ------------------------------------------------------------------ главный рендер */

/**
 * @param {object} model - результат normalizeModel
 * @param {{ wallpaper?: Buffer, avatar?: Buffer }} assets
 * @returns {Promise<{ png: Buffer, width: number, height: number }>}
 */
async function renderChat(model, assets = {}) {
  ensureFonts();
  const phoneOn = model.phone.enabled;
  const topInset = phoneOn ? T.statusBar.height : 14;
  const headerH = T.header.height;
  const headerBottom = topInset + headerH + 12;
  const input = model.options.inputBar;
  const bottomArea = (input ? T.inputBar.height + 10 : 0) + (phoneOn ? (input ? T.inputBar.bottom - 10 : 34) : (input ? 16 : 12));

  // Измерения (временный canvas только для measureText)
  const probe = createCanvas(10, 10).getContext('2d');
  const byId = new Map(model.messages.map((m) => [m.id, m]));
  const flags = groupFlags(model.messages);
  const items = model.messages.map((m, i) => layoutMessage(probe, model, m, flags[i], byId));

  // Вертикальная раскладка
  let y = 0;
  items.forEach((it, i) => {
    const prev = items[i - 1];
    let gap = 0;
    if (prev) {
      if (it.kind === 'date' || prev.kind === 'date') gap = T.datePill.marginY;
      else gap = it.flags.first ? T.bubble.gapBetweenGroups : T.bubble.gapInGroup;
    }
    y += gap;
    it.y = y;
    y += it.h;
  });
  const contentH = y;

  let height;
  let shift;
  if (model.options.output === 'phone') {
    height = T.phoneHeight;
    shift = height - bottomArea - 8 - contentH; // сообщения прижаты к панели ввода; лишнее сверху обрезается
  } else {
    height = Math.ceil(headerBottom + 4 + contentH + 8 + bottomArea);
    shift = headerBottom + 4;
  }
  if (height * S > T.maxHeightPx) {
    const err = new Error('Картинка получилась слишком высокой. Уберите часть сообщений или выберите режим «Экран телефона».');
    err.code = 'too_tall';
    throw err;
  }

  const canvas = createCanvas(W * S, height * S);
  const ctx = canvas.getContext('2d');
  ctx.scale(S, S);

  // Обои
  const wp = await prepareWallpaper(assets.wallpaper || null, W * S, height * S);
  if (wp.image) ctx.drawImage(wp.image, 0, 0, W, height);
  else { ctx.fillStyle = T.colors.wallpaperFallback; ctx.fillRect(0, 0, W, height); }
  const glassInfo = { blurred: wp.blurred, height };

  // Сообщения
  const outGrad = ctx.createLinearGradient(0, 0, 0, height);
  outGrad.addColorStop(0, model.bubbles.outFrom);
  outGrad.addColorStop(1, model.bubbles.outTo);
  const inFill = rgba(model.bubbles.in, model.bubbles.inAlpha);

  ctx.save();
  ctx.beginPath(); ctx.rect(0, headerBottom - 6, W, height); ctx.clip(); // старые сообщения уходят под шапку
  items.forEach((it) => {
    const top = shift + it.y;
    if (top + it.h < 0 || top > height) return;
    drawItem(ctx, model, it, top, { outGrad, inFill });
  });
  ctx.restore();

  // Шапка
  if (phoneOn) drawStatusBar(ctx, model.phone);
  drawHeader(ctx, model, glassInfo, topInset, assets.avatarImage);
  if (input) drawInputBar(ctx, model, glassInfo, height, phoneOn);
  if (phoneOn) {
    const hi = T.inputBar.homeIndicator;
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    roundRectPath(ctx, (W - hi.w) / 2, height - hi.h - hi.y + 2, hi.w, hi.h, 2.5, 2.5, 2.5, 2.5);
    ctx.fill();
  }

  // Водяной знак
  ctx.font = FONT(500, T.watermark.size);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = `rgba(255,255,255,${T.watermark.alpha})`;
  ctx.fillText(T.watermark.text, W - T.watermark.margin, height - T.watermark.margin - (phoneOn ? 14 : 0));

  const png = addPngText(await canvas.encode('png'), 'Software', 'Generated by Toolkit (fake chat)');
  return { png, width: W * S, height: height * S };
}

function drawHeader(ctx, model, glassInfo, topInset, avatarImage) {
  const H = T.header;
  const rowY = topInset;
  const btn = H.button;
  const cy = rowY + H.height / 2;
  // назад
  glass(ctx, glassInfo, H.side, cy - btn / 2, btn, btn, btn / 2);
  drawChevron(ctx, H.side + btn / 2 - 1, cy, '#fff');
  // аватар
  const ax = W - H.side - H.avatar / 2;
  drawAvatar(ctx, ax, cy, H.avatar, model.contact, avatarImage);
  // центральная «таблетка»
  const px = H.side + btn + H.gap;
  const pw = W - H.side - H.avatar - H.gap - px;
  glass(ctx, glassInfo, px, rowY, pw, H.height, H.pillRadius);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const mt = makeMeasurer(ctx);
  const nick = ellipsize(mt(FONT(600, T.font.title)), model.contact.nick, pw - 24);
  ctx.fillStyle = '#fff';
  ctx.font = FONT(600, T.font.title);
  ctx.fillText(nick, px + pw / 2, rowY + 19);
  const status = ellipsize(mt(FONT(400, T.font.status)), statusText(model.lang, model.contact.status), pw - 24);
  ctx.fillStyle = model.contact.status.mode === 'online' ? '#7CC4FF' : T.colors.status;
  ctx.font = FONT(400, T.font.status);
  ctx.fillText(status, px + pw / 2, rowY + 35);
}

/** Векторная скрепка: центр (cx, cy), размер задаёт scale. Линия и цвет берутся из текущего ctx. */
function drawPaperclip(ctx, cx, cy, scale = 1) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.PI / 4);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(1.5, -2.5);
  ctx.lineTo(1.5, 4.5);
  ctx.arc(0, 4.5, 1.5, 0, Math.PI, false);
  ctx.lineTo(-1.5, -5.5);
  ctx.arc(1, -5.5, 2.5, Math.PI, 0, false);
  ctx.lineTo(3.5, 6);
  ctx.arc(0, 6, 3.5, 0, Math.PI, false);
  ctx.lineTo(-3.5, -3);
  ctx.lineWidth = 1.8 / scale;
  ctx.stroke();
  ctx.restore();
}

function drawInputBar(ctx, model, glassInfo, height, phoneOn) {
  const B = T.inputBar;
  const y = height - B.height - (phoneOn ? B.bottom : 14);
  const side = B.side;
  const circle = B.height;
  glass(ctx, glassInfo, side, y, circle, circle, circle / 2);
  glass(ctx, glassInfo, W - side - circle, y, circle, circle, circle / 2);
  const px = side + circle + B.gap;
  const pw = W - side * 2 - circle * 2 - B.gap * 2;
  glass(ctx, glassInfo, px, y, pw, circle, circle / 2);

  ctx.fillStyle = T.colors.status;
  ctx.font = FONT(400, T.font.placeholder);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(img(model.lang, 'placeholder'), px + 16, y + circle / 2 + 0.5);

  ctx.save();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  // скрепка (как SF Symbol "paperclip": три вложенные петли, наклон 45°)
  const ax = side + circle / 2; const ay = y + circle / 2;
  drawPaperclip(ctx, ax, ay, 1.05);
  // микрофон
  const mx = W - side - circle / 2; const my = y + circle / 2;
  roundRectPath(ctx, mx - 3.5, my - 9, 7, 13, 3.5, 3.5, 3.5, 3.5);
  ctx.stroke();
  ctx.beginPath(); ctx.arc(mx, my + 0.5, 7, 0, Math.PI); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(mx, my + 7.5); ctx.lineTo(mx, my + 10.5); ctx.stroke();
  // стикер в таблетке
  const sx = px + pw - 22; const sy = y + circle / 2;
  ctx.beginPath(); ctx.arc(sx, sy, 8.5, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(sx - 3, sy - 2, 1, 0, Math.PI * 2); ctx.arc(sx + 3, sy - 2, 1, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.beginPath(); ctx.arc(sx, sy + 1, 4, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  ctx.restore();
}

function drawItem(ctx, model, it, top, fills) {
  const side = T.bubble.side;
  const x = it.out ? W - side - it.w : side;

  if (it.kind === 'date') {
    const px = (W - it.w) / 2;
    ctx.fillStyle = T.datePill.bg;
    roundRectPath(ctx, px, top, it.w, it.h, it.h / 2, it.h / 2, it.h / 2, it.h / 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = FONT(500, T.font.date);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(it.m.text, W / 2, top + it.h / 2 + 0.5);
    return;
  }
  if (it.kind === 'sticker') {
    ctx.font = `${T.sticker.size - 12}px "Noto Color Emoji", "Inter Regular"`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(it.m.emoji || '🙂', x + it.w / 2, top + it.h / 2 - 2);
    return;
  }

  // фон пузыря
  bubblePath(ctx, x, top, it.w, it.h, { out: it.out, first: it.flags.first, last: it.flags.last });
  ctx.save();
  ctx.fillStyle = it.out ? fills.outGrad : fills.inFill;
  ctx.fill();
  ctx.restore();

  const padX = T.bubble.padX;
  let cy = top + T.bubble.padY;
  const cx = x + padX;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  if (it.reply) {
    const r = it.reply;
    ctx.fillStyle = T.reply.bg;
    roundRectPath(ctx, cx - 4, cy, it.contentW + 8, r.h, T.reply.radius, T.reply.radius, T.reply.radius, T.reply.radius);
    ctx.fill();
    ctx.fillStyle = '#fff';
    roundRectPath(ctx, cx - 4, cy, T.reply.bar, r.h, 1.5, 1.5, 1.5, 1.5);
    ctx.fill();
    const tx = cx - 4 + T.reply.bar + T.reply.gap;
    ctx.font = FONT(600, T.font.quote);
    ctx.fillText(r.nameText, tx, cy + T.reply.padY + 1);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = FONT(400, T.font.quote);
    ctx.fillText(r.quoteText, tx, cy + T.reply.padY + r.qh + 1);
    cy += r.h + 4;
  }

  if (it.kind === 'photo') {
    const g = ctx.createLinearGradient(cx, cy, cx + it.mediaW, cy + it.mediaH);
    g.addColorStop(0, '#5B6B8C'); g.addColorStop(1, '#2F3A55');
    ctx.fillStyle = g;
    roundRectPath(ctx, cx, cy, it.contentW, it.mediaH, 12, 12, 12, 12);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = FONT(500, 15);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`🖼 ${img(model.lang, 'photo')}`, cx + it.contentW / 2, cy + it.mediaH / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    cy += it.mediaH + (it.hasText ? 4 : 0);
  }

  if (it.kind === 'voice') {
    const v = T.voice;
    const py = cy + 20;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath(); ctx.arc(cx + v.play / 2, py, v.play / 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = it.out ? model.bubbles.outFrom : '#6C5CE7';
    ctx.beginPath(); ctx.moveTo(cx + v.play / 2 - 3, py - 6); ctx.lineTo(cx + v.play / 2 + 6, py); ctx.lineTo(cx + v.play / 2 - 3, py + 6); ctx.closePath(); ctx.fill();
    const bx = cx + v.play + 8;
    const bars = 22; const bwid = 2; const gap = 2.2;
    for (let i = 0; i < bars; i += 1) {
      const hh = 4 + Math.abs(Math.sin(i * 1.7 + it.m.id)) * 14;
      ctx.fillStyle = i < 8 ? '#fff' : 'rgba(255,255,255,0.45)';
      roundRectPath(ctx, bx + i * (bwid + gap), py - hh / 2 - 3, bwid, hh, 1, 1, 1, 1);
      ctx.fill();
    }
    ctx.font = FONT(400, T.font.time);
    ctx.fillStyle = it.out ? T.colors.outTime : T.colors.inTime;
    ctx.fillText(it.m.duration || '0:05', bx, py + 8);
    cy += it.mediaH;
  }

  if (it.hasText) {
    ctx.fillStyle = T.colors.text;
    ctx.font = FONT(400, T.font.message);
    it.lines.forEach((line, i) => ctx.fillText(line, cx, cy + i * it.lh + 1));
    cy += it.lines.length * it.lh;
  }

  // время и галочки
  const metaY = it.hasText && !it.inline ? cy + 1 : top + it.h - T.bubble.padY - 14;
  const bottomY = top + it.h - T.bubble.padY - 14;
  ctx.font = FONT(400, T.font.time);
  ctx.fillStyle = it.out ? T.colors.outTime : T.colors.inTime;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  const right = cx + it.contentW;
  const my = it.inline ? bottomY : metaY;
  ctx.fillText(it.metaText, right - (it.out ? 17 : 0), my + 1);
  if (it.out) drawCheck(ctx, right - 14, my + 1.5, T.colors.tick, it.m.status !== 'sent');
}

/* ------------------------------------------------------------------ PNG: текстовый чанк */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

/** Дописывает tEXt-чанк сразу после IHDR: метаданные «создано в Toolkit». */
function addPngText(png, key, text) {
  const data = Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0]), Buffer.from(text, 'latin1')]);
  const type = Buffer.from('tEXt');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
  const insertAt = 8 + 4 + 4 + 13 + 4; // подпись + (длина, тип, данные, CRC) IHDR
  return Buffer.concat([png.subarray(0, insertAt), len, type, data, crc, png.subarray(insertAt)]);
}

module.exports = { renderChat, addPngText, prepareAvatarImage: async (buffer) => loadImage(buffer) };
