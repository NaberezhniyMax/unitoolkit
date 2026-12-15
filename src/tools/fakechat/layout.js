// Перенос текста и измерения: чистые функции без canvas (измеритель передаётся снаружи) - так их можно тестировать отдельно.

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** Разбивка на «символы как их видит человек»: эмодзи с модификаторами и ZWJ-последовательности не рвутся. */
function graphemes(text) {
  return segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
}

/**
 * Перенос по словам. Слово шире строки переносится по символам.
 * @param {(text: string) => number} measure - ширина строки в тех же единицах, что maxWidth
 * @returns {string[]} строки (пустая строка - пустой абзац)
 */
function wrapText(measure, text, maxWidth) {
  const lines = [];
  String(text).split('\n').forEach((paragraph) => {
    if (!paragraph.trim()) { lines.push(''); return; }
    let line = '';
    const push = () => { lines.push(line.replace(/\s+$/, '')); line = ''; };

    paragraph.split(/(?<=\s)|(?=\s)/).forEach((token) => {
      if (!token) return;
      const candidate = line + token;
      if (measure(candidate.replace(/\s+$/, '')) <= maxWidth) { line = candidate; return; }
      if (/^\s+$/.test(token)) { if (line) push(); return; } // пробел на границе строки не переносится вниз
      if (line.trim()) push();
      if (measure(token) <= maxWidth) { line = token; return; }
      // слово длиннее строки: по символам
      let chunk = '';
      graphemes(token).forEach((g) => {
        if (chunk && measure(chunk + g) > maxWidth) { lines.push(chunk); chunk = g; } else chunk += g;
      });
      line = chunk;
    });
    if (line.trim() || !lines.length) push();
  });
  return lines;
}

/** Ширина самой длинной строки и ширина последней. */
function lineStats(measure, lines) {
  const widths = lines.map((l) => measure(l));
  return { widest: Math.max(0, ...widths), last: widths.length ? widths[widths.length - 1] : 0 };
}

/**
 * Куда поставить время и галочки: в последнюю строку текста (если хватает места) либо на новую.
 * @returns {{ inline: boolean, width: number }} width - ширина содержимого пузыря
 */
function placeMeta({ textWidest, lastLine, metaWidth, maxContentWidth, gap = 8 }) {
  const inline = lastLine + gap + metaWidth <= maxContentWidth;
  const width = inline ? Math.max(textWidest, lastLine + gap + metaWidth) : Math.max(textWidest, metaWidth);
  return { inline, width };
}

/** Серии: подряд идущие сообщения одного автора без даты между ними. @returns {{first: boolean, last: boolean}[]} */
function groupFlags(messages) {
  return messages.map((m, i) => {
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const same = (a, b) => a && b && a.type !== 'date' && b.type !== 'date' && Boolean(a.out) === Boolean(b.out);
    return { first: !same(prev, m), last: !same(m, next) };
  });
}

module.exports = { wrapText, lineStats, placeMeta, groupFlags, graphemes };
