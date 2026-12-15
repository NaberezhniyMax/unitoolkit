const fs = require('fs/promises');
const path = require('path');
const { runBinary } = require('../../utils/systemTools');

// Подготовка Markdown "для нейросетей": единые переводы строк, без мусорных символов и длинных пустот,
// сверху - короткий YAML-блок с происхождением документа (модель понимает, что перед ней).

const yamlString = (value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;

/**
 * Служебный блок, который раньше дописывался сверху конвертированного файла (source / converted_with /
 * converted_at): водяной знак конвертера. Вырезается из результата и из присланных файлов.
 * Чужой YAML-блок (без converted_with) не трогаем.
 */
const CONVERTER_HEADER = /^\uFEFF?---[ \t]*\r?\n(?=(?:[^\n]*\n){0,6}?converted_with:)(?:[^\n]*\r?\n){1,6}?---[ \t]*(?:\r?\n|$)\s*/;

function stripConverterHeader(text) {
  const src = String(text ?? '');
  const match = CONVERTER_HEADER.exec(src);
  if (!match) return src;
  const block = match[0];
  // Защита: вырезаем, только если в блоке есть наши ключи, а не произвольный YAML.
  return /(^|\n)converted_with:/.test(block) && /(^|\n)(source|converted_at):/.test(block) ? src.slice(block.length) : src;
}

/**
 * @param {string} text - Markdown (или простой текст) от провайдера / локального конвертера
 * @param {{ sourceName: string, via: string, frontMatter?: boolean, now?: Date }} meta
 * frontMatter по умолчанию выключен: блок с источником - это водяной знак, он добавляется только по явной просьбе.
 */
function normalizeMarkdown(text, { sourceName, via, frontMatter = false, now = new Date() }) {
  text = stripConverterHeader(text);
  let body = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B\u2060]/g, '') // управляющие и "нулевой ширины"
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (frontMatter && !body.startsWith('---\n')) {
    const head = [
      '---',
      `source: ${yamlString(sourceName)}`,
      `converted_with: ${via === 'local' ? 'toolkit-local' : via}`,
      `converted_at: ${now.toISOString()}`,
      '---',
    ].join('\n');
    body = `${head}\n\n${body}`;
  }
  return `${body}\n`;
}

/* ---------------------------------------------- локальная конвертация */

const decodeEntities = (s) => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Минимальный HTML -> Markdown: заголовки, списки, абзацы, ссылки, жирный/курсив. Без внешних библиотек. */
function htmlToMarkdown(html) {
  let s = String(html)
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, inner) => `\n\n${'#'.repeat(Number(level))} ${inner.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => `[${inner.replace(/<[^>]+>/g, '').trim()}](${href})`)
    .replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|tr|ul|ol|table)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  return s;
}

async function pdfToText(inputPath) {
  const pdfParse = require('pdf-parse'); // eslint-disable-line global-require
  const parsed = await pdfParse(await fs.readFile(inputPath));
  return parsed.text;
}

async function officeToText(inputPath, workDir) {
  await runBinary('soffice', ['--headless', '--convert-to', 'txt:Text', '--outdir', workDir, inputPath]);
  const out = path.join(workDir, `${path.basename(inputPath, path.extname(inputPath))}.txt`);
  return fs.readFile(out, 'utf8');
}

/** Расширения, которые умеет локальный конвертер (облако поддерживает больше). */
const LOCAL_FORMATS = ['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'markdown', 'html', 'htm'];

/**
 * Запасной вариант без облака. Качество ниже, чем у облачных конвертеров: у PDF и Word нет таблиц и
 * заголовков (только текст), у HTML и Markdown структура сохраняется.
 * @returns {Promise<string>} путь к .md-файлу
 */
async function localToMarkdown(inputPath, fileName, workDir) {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  let text;
  if (['md', 'markdown', 'txt'].includes(ext)) text = await fs.readFile(inputPath, 'utf8');
  else if (['html', 'htm'].includes(ext)) text = htmlToMarkdown(await fs.readFile(inputPath, 'utf8'));
  else if (ext === 'pdf') text = await pdfToText(inputPath);
  else if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) text = await officeToText(inputPath, workDir);
  else throw new Error(`Формат ${ext || '(нет)'} не поддерживается без облачного конвертера.`);

  const out = path.join(workDir, `local-${Date.now()}.md`);
  await fs.writeFile(out, text, 'utf8');
  return out;
}

module.exports = { normalizeMarkdown, stripConverterHeader, htmlToMarkdown, localToMarkdown, LOCAL_FORMATS };
