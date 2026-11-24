const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { createDefaultSession, getAwaitingInput } = require('../utils/session');
const { findAction } = require('../utils/actionRegistry');
const { createWorkDir } = require('../utils/fileUtils');

// "Headless"-контекст: притворяется Telegraf ctx и перехватывает всё, что инструмент бота
// "отправил в чат" (тексты и файлы). Благодаря этому Mini App запускает ТЕ ЖЕ самые
// инструменты, что и бот (ffmpeg-пайплайны, PDF, сетевые проверки и т.д.), без
// дублирования логики: Mini App "нажимает кнопки" и "присылает файлы/текст" программно.

const TRANSIENT_PREFIX = /^\s*(⏳|🔄 Обраб)/; // индикаторы "Processing..." - не результат
// Сообщение об ошибке начинается с маркера либо идёт сразу после строки-заголовка инструмента
// ("🔎 *DNS Lookup*\n\n⚠️ ..."). Маркер ❌/⚠️ в середине длинного отчёта ошибкой не считается.
const MARK = '(?:⚠️|⚠|❌|🚧|🚫)';
const FAILURE_PREFIX = new RegExp(`^\\s*${MARK}|^[^\\n]*\\n\\n\\s*${MARK}`);

const EXT_BY_MEDIA_GROUP_TYPE = { photo: '.png', video: '.mp4', audio: '.mp3', document: '' };

function stripMarkdown(text) {
  return String(text ?? '')
    .replace(/```[a-z]*\n?([\s\S]*?)```/g, '$1')
    .replace(/\\([_*`[\]])/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .trim();
}

class HeadlessContext {
  /**
   * @param {{ user: { id:number, first_name?:string, username?:string, language_code?:string }, outDir: string }} options
   */
  constructor({ user, outDir }) {
    this.from = { id: user.id, first_name: user.first_name, username: user.username, language_code: user.language_code, is_bot: false };
    this.chat = { id: user.id, type: 'private' };
    this.session = createDefaultSession();
    this.updateType = 'callback_query';
    this.isHeadless = true; // инструменты не должны слать "оформление" (заставки), всё отправленное станет результатом
    this.outDir = outDir;
    this.callbackQuery = null;
    this.match = null;
    this.message = {};

    this._nextId = 1;
    this._replies = new Map(); // message_id -> { id, text, parseMode }
    this._slot = null; // текст сообщения, которое "правит" editMessageText от кнопки
    this.files = []; // { name, size, path, as, caption }
    this._fileCounter = 0;

    // replyWithPhoto / replyWithDocument / ...: перехватываем отправку файлов
    const kinds = { Photo: 'photo', Document: 'document', Audio: 'audio', Voice: 'voice', Video: 'video', VideoNote: 'videoNote', Animation: 'animation', Sticker: 'sticker' };
    Object.entries(kinds).forEach(([suffix, as]) => { this[`replyWith${suffix}`] = this._sendFile(as); });

    const self = this;
    this.telegram = {
      async deleteMessage(_chatId, messageId) { self._replies.delete(messageId); return true; },
      async editMessageText(_chatId, messageId, _inlineId, text, extra = {}) {
        const existing = self._replies.get(messageId);
        if (existing) { existing.text = String(text); existing.parseMode = extra.parse_mode || null; }
        return true;
      },
      async sendMessage(_chatId, text, extra = {}) { return self._addReply(text, extra); },
      async getFileLink() { throw new Error('getFileLink недоступен в Mini App'); },
      async sendChatAction() { return true; },
    };
  }

  _addReply(text, extra = {}) {
    const id = this._nextId++;
    this._replies.set(id, { id, text: String(text), parseMode: extra.parse_mode || null });
    return { message_id: id, chat: { id: this.chat.id }, text: String(text) };
  }

  async reply(text, extra = {}) { return this._addReply(text, extra); }

  async editMessageText(text, extra = {}) {
    this._slot = { text: String(text), parseMode: extra.parse_mode || null };
    return true;
  }

  async answerCbQuery() { return true; }
  async deleteMessage() { return true; }
  async sendChatAction() { return true; }

  async _captureFile(source, filename, as, caption) {
    this._fileCounter += 1;
    const rawName = path.basename(String(filename || `file-${this._fileCounter}`)).replace(/[^\p{L}\p{N}._ ()-]/gu, '_') || `file-${this._fileCounter}`;
    // Инструменты бота добавляют к имени метку времени (sample-1794684581942.mp4) для уникальности -
    // в Mini App она только мешает: убираем её из отображаемого имени.
    const safeName = rawName.replace(/-\d{12,}(?=(-part\d)?\.[^.]+$)/, '') || rawName;
    const dest = path.join(this.outDir, `${String(this._fileCounter).padStart(2, '0')}-${safeName}`);
    // Копируем СРАЗУ: инструменты удаляют свою рабочую папку сразу после отправки результата.
    if (Buffer.isBuffer(source)) await fs.writeFile(dest, source);
    else if (typeof source === 'string') await fs.copyFile(source, dest);
    else if (source && typeof source.pipe === 'function') {
      const chunks = [];
      for await (const chunk of source) chunks.push(chunk);
      await fs.writeFile(dest, Buffer.concat(chunks));
    } else throw new Error('Неподдерживаемый источник файла');
    const stat = await fs.stat(dest);
    const entry = { name: safeName, size: stat.size, path: dest, as, caption: caption ? stripMarkdown(caption) : null };
    this.files.push(entry);
    return { message_id: this._nextId++, chat: { id: this.chat.id } };
  }

  _sendFile(as) {
    return async (file, extra = {}) => {
      const source = file && typeof file === 'object' && 'source' in file ? file.source : file;
      const filename = (file && file.filename) || (typeof source === 'string' ? path.basename(source) : undefined);
      return this._captureFile(source, filename, as, extra.caption);
    };
  }

  async replyWithMediaGroup(group) {
    for (const item of group) {
      const source = item?.media && typeof item.media === 'object' && 'source' in item.media ? item.media.source : item?.media;
      const ext = EXT_BY_MEDIA_GROUP_TYPE[item?.type] ?? '';
      // eslint-disable-next-line no-await-in-loop
      await this._captureFile(source, `page-${this._fileCounter + 1}${ext}`, item?.type || 'document', null);
    }
    return [];
  }

  /** Итог запуска: файлы, текстовые ответы и признак ошибки. */
  collect() {
    const replies = [...this._replies.values()]
      .filter((r) => r.text.trim() && !TRANSIENT_PREFIX.test(r.text))
      .map((r) => ({ text: r.text, parseMode: r.parseMode }));

    // Если инструмент ничего не "отправил" новым сообщением, а только правил сообщение по
    // кнопке (как "Бесполезный факт" или "Скидки в Steam"), результат лежит в slot.
    const slotText = this._slot && this._slot.text.trim() && !TRANSIENT_PREFIX.test(this._slot.text) ? this._slot : null;
    const texts = replies.length ? replies : (this.files.length ? [] : (slotText ? [slotText] : []));

    return { files: this.files, texts };
  }
}

/** "Нажимает" кнопку: находит зарегистрированный bot.action и вызывает его с этим контекстом. */
async function press(ctx, data) {
  const found = findAction(data);
  if (!found) throw new Error(`В боте нет действия «${data}»`);
  ctx.callbackQuery = { data, message: { message_id: 0, chat: ctx.chat } };
  ctx.match = found.match;
  ctx.updateType = 'callback_query';
  for (const handler of found.handlers) {
    // eslint-disable-next-line no-await-in-loop
    await handler(ctx, async () => {});
  }
}

/** Отдаёт файл инструменту, который его ждёт. */
async function feedFile(ctx, tool, file) {
  ctx.callbackQuery = null;
  ctx.updateType = 'message';
  await tool.handleFileInput(ctx, file);
}

async function feedText(ctx, tool, text) {
  ctx.callbackQuery = null;
  ctx.updateType = 'message';
  ctx.message = { text };
  await tool.handleTextInput(ctx, text);
}

/** Создаёт описание файла в формате, который ждут инструменты бота (см. utils/incomingFile). */
async function prepareInputFile({ sourcePath, fileName, mimeType, fileSize, caption }) {
  const workDir = await createWorkDir();
  const safeName = path.basename(fileName || 'file').replace(/[^\p{L}\p{N}._ ()-]/gu, '_') || 'file';
  const localPath = path.join(workDir, safeName);
  await fs.copyFile(sourcePath, localPath);
  return { localPath, workDir, fileName: safeName, mimeType: mimeType || null, fileSize: fileSize ?? (await fs.stat(localPath)).size, caption };
}

module.exports = {
  HeadlessContext,
  press,
  feedFile,
  feedText,
  prepareInputFile,
  stripMarkdown,
  FAILURE_PREFIX,
  getAwaitingInput,
};
