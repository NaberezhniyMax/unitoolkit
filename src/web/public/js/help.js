import { state } from './state.js';
import { $$, esc, ic, copyText } from './util.js';
import { toast } from './ui.js';
import { deepLink } from './links.js';

export function renderHelp(content) {
  const commands = state.config?.commands || [];
  const storage = state.me?.limits?.storageMinutes || state.config?.storageMinutes || 15;
  content.innerHTML = `
    <div class="card">
      <h3>Как это работает</h3>
      <p>1. Загрузите файл на главной или выберите инструмент в каталоге.</p>
      <p>2. Настройте параметры и запустите обработку.</p>
      <p>3. Прогресс откроется автоматически. К задачам можно вернуться с главной.</p>
      <p>4. Скачайте результат или отправьте его в чат с ботом.</p>
      <p>Результат хранится ${storage} минут. Файлы, которые вы присылали боту, появляются на главной в разделе «Последние файлы из чата».</p>
    </div>
    <div class="card">
      <h3>Что считается на устройстве</h3>
      <p>Хеши, UUID, Base64, шифр Цезаря, пароли, время Unix, JWT и текстовые инструменты работают прямо в приложении - без сервера и без загрузки данных.</p>
    </div>
    <h2>Команды бота (нажмите, чтобы скопировать)</h2>
    <div class="list">
      ${commands.map(([cmd, desc]) => `<button class="li" data-cmd="${esc(cmd)}"><span class="gr"><b>${esc(cmd)}</b><small>${esc(desc)}</small></span>${ic('copy')}</button>`).join('')}
    </div>
    <button class="btn alt" id="help-bot">${ic('bot')} Открыть бота</button>`;

  $$('[data-cmd]', content).forEach((b) => {
    b.onclick = async () => toast((await copyText(b.dataset.cmd)) ? `Скопировано: ${b.dataset.cmd}` : b.dataset.cmd);
  });
  content.querySelector('#help-bot').onclick = () => deepLink('');
}
