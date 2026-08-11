const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const TITLE_FONT_FAMILY = 'PT Serif Bold';
const CAPTION_FONT_FAMILY = 'PT Serif';

let fontsRegistered = false;

/**
 * Регистрирует шрифты PT Serif (с поддержкой кириллицы) один раз за время жизни процесса.
 * Шрифты лежат в src/assets/fonts — так рендер не зависит от того, установлены ли
 * системные шрифты на сервере (актуально и для Windows, и для Linux-хостинга).
 */
function ensureFonts() {
  if (fontsRegistered) return;
  const fontsDir = path.join(__dirname, '../../../../assets/fonts');
  GlobalFonts.registerFromPath(path.join(fontsDir, 'PTSerif-Bold.ttf'), TITLE_FONT_FAMILY);
  GlobalFonts.registerFromPath(path.join(fontsDir, 'PTSerif-Regular.ttf'), CAPTION_FONT_FAMILY);
  fontsRegistered = true;
}

const CANVAS_WIDTH = 800;
const OUTER_MARGIN = 40; // чёрное поле вокруг рамки и по краям холста
const FRAME_GAP = 8; // расстояние между двумя линиями двойной рамки
const FRAME_LINE_INSET = 4; // отступ фото от внутренней линии рамки
const IMAGE_MAX_WIDTH = CANVAS_WIDTH - OUTER_MARGIN * 2 - FRAME_GAP * 2 - FRAME_LINE_INSET * 2;
const IMAGE_MAX_HEIGHT = 480;
const TITLE_FONT_SIZE = 42;
const TITLE_LETTER_SPACING = 4;
const TITLE_LINE_HEIGHT = TITLE_FONT_SIZE + 12;
const CAPTION_FONT_SIZE = 22;
const CAPTION_LINE_HEIGHT = CAPTION_FONT_SIZE + 8;
const MAX_TITLE_LINES = 3;
const MAX_CAPTION_LINES = 5;

/**
 * Разбивает текст на строки по словам так, чтобы каждая строка не превышала maxWidth
 * согласно переданной функции измерения ширины.
 */
function wrapByWords(measureFn, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && measureFn(candidate) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function measureSpacedWidth(ctx, text, spacing) {
  let width = 0;
  for (const ch of text) width += ctx.measureText(ch).width;
  return width + spacing * Math.max(text.length - 1, 0);
}

/** Рисует текст с трекингом (letter-spacing) по центру относительно centerX. */
function drawSpacedText(ctx, text, centerX, y, spacing) {
  ctx.textAlign = 'left';
  const totalWidth = measureSpacedWidth(ctx, text, spacing);
  let x = centerX - totalWidth / 2;
  for (const ch of text) {
    ctx.fillText(ch, x, y);
    x += ctx.measureText(ch).width + spacing;
  }
}

function truncateLines(lines, maxLines) {
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1].replace(/[.…]+$/, '')}…`;
  return kept;
}

/**
 * Генерирует классический демотиватор: фото в двойной белой рамке на чёрном фоне,
 * заглавный заголовок и подпись серым шрифтом ниже.
 * @param {string} photoPath - путь к исходному изображению
 * @param {string} titleText - заголовок (будет приведён к верхнему регистру)
 * @param {string} captionText - подпись под заголовком (может быть пустой)
 * @returns {Promise<Buffer>} PNG-изображение
 */
async function renderDemotivator(photoPath, titleText, captionText) {
  ensureFonts();

  const image = await loadImage(photoPath);
  const scale = Math.min(IMAGE_MAX_WIDTH / image.width, IMAGE_MAX_HEIGHT / image.height, 1);
  const imgWidth = Math.max(1, Math.round(image.width * scale));
  const imgHeight = Math.max(1, Math.round(image.height * scale));

  const frameWidth = imgWidth + (FRAME_GAP + FRAME_LINE_INSET) * 2;
  const frameHeight = imgHeight + (FRAME_GAP + FRAME_LINE_INSET) * 2;
  const canvasWidth = frameWidth + OUTER_MARGIN * 2;
  const textMaxWidth = canvasWidth - OUTER_MARGIN * 2;

  // Отдельный measure-контекст нужен ДО создания основного канваса, т.к. высота
  // холста зависит от количества строк заголовка/подписи.
  const measureCtx = createCanvas(10, 10).getContext('2d');

  const title = String(titleText || '').trim().toUpperCase();
  measureCtx.font = `${TITLE_FONT_SIZE}px "${TITLE_FONT_FAMILY}"`;
  let titleLines = title
    ? wrapByWords((t) => measureSpacedWidth(measureCtx, t, TITLE_LETTER_SPACING), title, textMaxWidth)
    : [];
  titleLines = truncateLines(titleLines, MAX_TITLE_LINES);

  const caption = String(captionText || '').trim();
  measureCtx.font = `${CAPTION_FONT_SIZE}px "${CAPTION_FONT_FAMILY}"`;
  let captionLines = caption ? wrapByWords((t) => measureCtx.measureText(t).width, caption, textMaxWidth) : [];
  captionLines = truncateLines(captionLines, MAX_CAPTION_LINES);

  const titleBlockHeight = titleLines.length ? titleLines.length * TITLE_LINE_HEIGHT + 30 : 0;
  const captionBlockHeight = captionLines.length ? captionLines.length * CAPTION_LINE_HEIGHT + 10 : 0;
  const canvasHeight = OUTER_MARGIN + frameHeight + titleBlockHeight + captionBlockHeight + OUTER_MARGIN;

  const canvas = createCanvas(canvasWidth, Math.round(canvasHeight));
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  const frameX = OUTER_MARGIN;
  const frameY = OUTER_MARGIN;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.strokeRect(frameX + 1, frameY + 1, frameWidth - 2, frameHeight - 2);
  ctx.strokeRect(frameX + FRAME_GAP, frameY + FRAME_GAP, frameWidth - FRAME_GAP * 2, frameHeight - FRAME_GAP * 2);

  const imgX = frameX + FRAME_GAP + FRAME_LINE_INSET;
  const imgY = frameY + FRAME_GAP + FRAME_LINE_INSET;
  ctx.drawImage(image, imgX, imgY, imgWidth, imgHeight);

  let cursorY = frameY + frameHeight + 50;

  if (titleLines.length) {
    ctx.fillStyle = '#ffffff';
    ctx.font = `${TITLE_FONT_SIZE}px "${TITLE_FONT_FAMILY}"`;
    ctx.textBaseline = 'alphabetic';
    titleLines.forEach((line) => {
      drawSpacedText(ctx, line, canvasWidth / 2, cursorY, TITLE_LETTER_SPACING);
      cursorY += TITLE_LINE_HEIGHT;
    });
    cursorY += 18;
  }

  if (captionLines.length) {
    ctx.fillStyle = '#a8a8a8';
    ctx.font = `${CAPTION_FONT_SIZE}px "${CAPTION_FONT_FAMILY}"`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    captionLines.forEach((line) => {
      ctx.fillText(line, canvasWidth / 2, cursorY);
      cursorY += CAPTION_LINE_HEIGHT;
    });
  }

  return canvas.encode('png');
}

module.exports = { renderDemotivator };
