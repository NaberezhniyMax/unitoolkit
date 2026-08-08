const fs = require('fs/promises');
const path = require('path');
const { runBinary } = require('./systemTools');

/**
 * Рендерит все страницы PDF в отдельные PNG-файлы в указанной папке.
 * @param {string} inputPath - путь к исходному PDF
 * @param {string} outDir - папка для сохранения PNG (обычно временная рабочая папка файла)
 * @param {number} [dpi=150] - разрешение растеризации
 * @returns {Promise<string[]>} пути к созданным PNG-файлам, отсортированные по номеру страницы
 */
async function renderPdfToPngPages(inputPath, outDir, dpi = 150) {
  const outputPattern = path.join(outDir, 'page-%03d.png');

  await runBinary('gs', [
    '-sDEVICE=png16m',
    `-r${dpi}`,
    '-dNOPAUSE',
    '-dQUIET',
    '-dBATCH',
    `-o${outputPattern}`,
    inputPath,
  ]);

  const files = (await fs.readdir(outDir))
    .filter((name) => name.startsWith('page-') && name.endsWith('.png'))
    .sort();

  return files.map((name) => path.join(outDir, name));
}

module.exports = { renderPdfToPngPages };
