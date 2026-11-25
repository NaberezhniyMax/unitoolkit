#!/usr/bin/env node
/* Согласует client_max_body_size в nginx с лимитами загрузки из .env и админ-панели.
 *
 *   node src/scripts/sync-nginx-limits.js            проверка: код выхода 1, если nginx пропускает меньше нужного
 *   node src/scripts/sync-nginx-limits.js --write    записать нужное значение (сначала создаётся копия .bak)
 *   node src/scripts/sync-nginx-limits.js --write --reload   то же + nginx -t и systemctl reload nginx
 *
 * Путь к конфигу: NGINX_SITE_PATH (по умолчанию /etc/nginx/sites-available/toolkit). Записывать нужно от root (sudo). */
require('dotenv').config();
const fs = require('fs/promises');
const { checkNginx, setNginxLimit, sitePath } = require('../web/nginxSync');
const { runBinary } = require('../utils/systemTools');

async function main() {
  const args = new Set(process.argv.slice(2));
  const state = await checkNginx();
  console.log(`Конфиг nginx: ${state.path}`);
  console.log(`Нужно пропускать запрос до ${state.requiredMb} МБ (самый большой лимит файла x 2, либо WEBAPP_MAX_REQUEST_MB).`);

  if (!state.readable) {
    console.error('Не удалось прочитать конфиг: проверьте путь (NGINX_SITE_PATH) и права.');
    process.exit(2);
  }
  console.log(`Сейчас в nginx: ${state.unlimited ? 'без ограничения' : `${state.nginxMb} МБ${state.defaulted ? ' (директивы нет - умолчание nginx)' : ''}`}.`);

  if (state.ok && !args.has('--write')) { console.log('OK: значения согласованы.'); return; }
  if (state.ok) { console.log('Менять нечего.'); return; }
  if (!args.has('--write')) {
    console.error('РАСХОЖДЕНИЕ: nginx вмещает меньше, чем разрешает приложение. Запустите с --write.');
    process.exit(1);
  }

  const file = sitePath();
  const original = await fs.readFile(file, 'utf8');
  await fs.writeFile(`${file}.bak`, original);
  await fs.writeFile(file, setNginxLimit(original, state.requiredMb));
  console.log(`Записано: client_max_body_size ${state.requiredMb}m; (копия: ${file}.bak)`);

  if (args.has('--reload')) {
    try {
      await runBinary('nginx', ['-t']);
      await runBinary('systemctl', ['reload', 'nginx']);
      console.log('nginx проверен и перезагружен.');
    } catch (err) {
      await fs.writeFile(file, original);
      console.error(`nginx отклонил конфиг, изменения откатил: ${err.message}`);
      process.exit(3);
    }
  } else {
    console.log('Осталось: sudo nginx -t && sudo systemctl reload nginx');
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); }).finally(() => { try { require('../utils/db').closeDb(); } catch (e) { /* нет базы - не страшно */ } }); // eslint-disable-line global-require
