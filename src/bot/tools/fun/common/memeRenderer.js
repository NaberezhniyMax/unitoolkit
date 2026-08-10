const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

// Переиспользуем тот же шрифт, что и Demotivator — он уже зарегистрирован в проекте,
// поддерживает кириллицу и не требует скачивания дополнительных файлов (Impact в
// комплекте нет, а жирная PT Serif в верхнем регистре с обводкой даёт похожий эффект).
const FONT_FAMILY = 'PT Serif Bold';

let fontsRegistered = false;

function ensureFonts() {
  if (fontsRegistered) return;
  const fontsDir = path.join(__dirname, '../../../../assets/fonts');
  GlobalFonts.registerFromPath(path.join(fontsDir, 'PTSerif-Bold.ttf'), FONT_FAMILY);
  fontsRegistered = true;
}

const CANVAS_MAX_WIDTH = 800;
const CANVAS_MAX_HEIGHT = 800;
const TEXT_MARGIN_X = 24;
const TEXT_MARGIN_Y = 18;
const STROKE_WIDTH = 6;
const MAX_LINES = 3;

function wrapByWords(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function truncateLines(lines, maxLines) {
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1].replace(/[.…]+$/, '')}…`;
  return kept;
}

/** Подбирает максимальный размер шрифта, при котором текст помещается в maxLines строк. */
function fitFontSize(ctx, text, maxWidth, maxLines, startSize, minSize) {
  for (let size = startSize; size >= minSize; size -= 2) {
    ctx.font = `${size}px "${FONT_FAMILY}"`;
    const lines = truncateLines(wrapByWords(ctx, text, maxWidth), maxLines);
    if (lines.length <= maxLines) return { size, lines };
  }
  ctx.font = `${minSize}px "${FONT_FAMILY}"`;
  return { size: minSize, lines: truncateLines(wrapByWords(ctx, text, maxWidth), maxLines) };
}

function drawOutlinedText(ctx, line, x, y) {
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = STROKE_WIDTH;
  ctx.strokeText(line, x, y);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(line, x, y);
}

/**
 * Накладывает классические мем-надписи (сверху/снизу, капс, белый текст с чёрной
 * обводкой) на присланное пользователем фото.
 * @param {string} photoPath
 * @param {string} topText
 * @param {string} bottomText
 * @returns {Promise<Buffer>} PNG-изображение
 */
async function renderMeme(photoPath, topText, bottomText) {
  ensureFonts();

  const image = await loadImage(photoPath);
  const scale = Math.min(CANVAS_MAX_WIDTH / image.width, CANVAS_MAX_HEIGHT / image.height, 1);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, width, height);

  const maxTextWidth = width - TEXT_MARGIN_X * 2;
  const startSize = Math.round(width / 10);
  const minSize = 18;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  const top = String(topText || '').trim().toUpperCase();
  if (top) {
    const { size, lines } = fitFontSize(ctx, top, maxTextWidth, MAX_LINES, startSize, minSize);
    ctx.font = `${size}px "${FONT_FAMILY}"`;
    let y = TEXT_MARGIN_Y + size;
    lines.forEach((line) => {
      drawOutlinedText(ctx, line, width / 2, y);
      y += size * 1.15;
    });
  }

  const bottom = String(bottomText || '').trim().toUpperCase();
  if (bottom) {
    const { size, lines } = fitFontSize(ctx, bottom, maxTextWidth, MAX_LINES, startSize, minSize);
    ctx.font = `${size}px "${FONT_FAMILY}"`;
    const lineHeight = size * 1.15;
    let y = height - TEXT_MARGIN_Y - (lines.length - 1) * lineHeight;
    lines.forEach((line) => {
      drawOutlinedText(ctx, line, width / 2, y);
      y += lineHeight;
    });
  }

  return canvas.encode('png');
}

module.exports = { renderMeme };
