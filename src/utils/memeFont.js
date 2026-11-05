const fs = require('fs');
const path = require('path');
const { GlobalFonts } = require('@napi-rs/canvas');

// Impact - проприетарный шрифт Microsoft, его нельзя класть в репозиторий. Поэтому порядок такой:
// 1) src/assets/fonts/Impact.ttf - если положить сюда свой файл, он будет использован везде;
// 2) системный Impact (есть на Windows и macOS);
// 3) Oswald Bold из assets/fonts (OFL, есть кириллица) - похожий узкий жирный гротеск,
//    нужен, чтобы на Linux-сервере без Impact текст не рисовался случайным шрифтом.
const FONTS_DIR = path.join(__dirname, '../assets/fonts');
const BUNDLED_IMPACT = ['Impact.ttf', 'impact.ttf'];
const FALLBACK_FILE = 'Oswald-Bold.ttf';
const FALLBACK_FAMILY = 'Meme Fallback';

let resolvedFamily = null;

function hasSystemFamily(name) {
  return GlobalFonts.families.some((item) => item.family === name);
}

/** Регистрирует шрифт один раз и возвращает имя семейства для ctx.font. */
function getMemeFontFamily() {
  if (resolvedFamily) return resolvedFamily;

  const bundled = BUNDLED_IMPACT.map((file) => path.join(FONTS_DIR, file)).find((file) => fs.existsSync(file));
  if (bundled) {
    GlobalFonts.registerFromPath(bundled, 'Impact');
    resolvedFamily = 'Impact';
  } else if (hasSystemFamily('Impact')) {
    resolvedFamily = 'Impact';
  } else {
    GlobalFonts.registerFromPath(path.join(FONTS_DIR, FALLBACK_FILE), FALLBACK_FAMILY);
    resolvedFamily = FALLBACK_FAMILY;
    console.warn('Impact не найден - для мемов и демотиваторов используется Oswald Bold. Положите Impact.ttf в src/assets/fonts, чтобы получить оригинал.');
  }

  return resolvedFamily;
}

module.exports = { getMemeFontFamily };
