process.env.DB_PATH = require('path').join(require('os').tmpdir(), `ngx-${process.pid}.db`);
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseNginxLimitMb, setNginxLimit, checkNginx } = require('../src/web/nginxSync');
const limits = require('../src/utils/limitsStore');

const CONF = `server {
    listen 443 ssl;
    server_name toolkit.example.com;

    location /api/ {
        client_max_body_size 100m;
        proxy_pass http://127.0.0.1:3000;
    }
}
`;

test('разбор директивы: единицы, 0 = без ограничений, отсутствие', () => {
  assert.strictEqual(parseNginxLimitMb(CONF), 100);
  assert.strictEqual(parseNginxLimitMb('client_max_body_size 2g;'), 2048);
  assert.strictEqual(parseNginxLimitMb('client_max_body_size 512k;'), 0.5);
  assert.strictEqual(parseNginxLimitMb('client_max_body_size 0;'), Infinity);
  assert.strictEqual(parseNginxLimitMb('server { }'), null);
  assert.strictEqual(parseNginxLimitMb('client_max_body_size 50m;\nclient_max_body_size 10m;'), 10, 'берём самое строгое');
});

test('запись: замена существующих и вставка после server_name', () => {
  assert.ok(setNginxLimit(CONF, 500).includes('        client_max_body_size 500m;'));
  assert.ok(!setNginxLimit(CONF, 500).includes('100m'));
  const inserted = setNginxLimit('server {\n    server_name a.b;\n}\n', 64);
  assert.match(inserted, /server_name a\.b;\n    client_max_body_size 64m;/);
  assert.throws(() => setNginxLimit('events {}', 1), /не найдено/);
});

test('проверка: расхождение при увеличении лимитов и согласование после записи', async () => {
  const file = path.join(os.tmpdir(), `site-${process.pid}`);
  fs.writeFileSync(file, CONF);
  process.env.NGINX_SITE_PATH = file;
  limits.setLimits({ maxUploadMb: 20, premiumMaxUploadMb: 40 }); // нужно 40 * 2 + 2 = 82
  let state = await checkNginx();
  assert.strictEqual(state.requiredMb, 82);
  assert.strictEqual(state.ok, true); // в nginx 100m - хватает

  limits.setLimits({ premiumMaxUploadMb: 500 });
  state = await checkNginx();
  assert.strictEqual(state.requiredMb, 1002);
  assert.strictEqual(state.ok, false);

  fs.writeFileSync(file, setNginxLimit(fs.readFileSync(file, 'utf8'), state.requiredMb));
  assert.strictEqual((await checkNginx()).ok, true);

  process.env.NGINX_SITE_PATH = '/nonexistent/x';
  state = await checkNginx();
  assert.strictEqual(state.readable, false);
  assert.strictEqual(state.ok, null);
});

test('WEBAPP_MAX_REQUEST_MB имеет приоритет над расчётом', async () => {
  process.env.WEBAPP_MAX_REQUEST_MB = '1500';
  assert.strictEqual((await checkNginx()).requiredMb, 1500);
  delete process.env.WEBAPP_MAX_REQUEST_MB;
});
