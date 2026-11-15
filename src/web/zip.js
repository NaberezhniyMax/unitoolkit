const fs = require('fs');

// Минимальный ZIP-писатель (метод "store", без сжатия): нужен, чтобы отдать несколько
// результатов (страницы PDF, две части видео) одним архивом без внешних зависимостей.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer, previous = 0) {
  let c = (previous ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/** Делает имена в архиве уникальными (a.pdf, a (2).pdf). */
function uniqueNames(files) {
  const used = new Map();
  return files.map((file) => {
    const count = used.get(file.name) || 0;
    used.set(file.name, count + 1);
    if (!count) return file.name;
    const dot = file.name.lastIndexOf('.');
    return dot > 0 ? `${file.name.slice(0, dot)} (${count + 1})${file.name.slice(dot)}` : `${file.name} (${count + 1})`;
  });
}

/**
 * Пишет ZIP в поток ответа. files: [{ name, path }]. Файлы читаются целиком по одному
 * (результаты ограничены лимитом загрузки), поэтому память не растёт от числа файлов.
 */
async function writeZip(res, files) {
  const names = uniqueNames(files);
  const central = [];
  let offset = 0;
  const { time, day } = dosDateTime();

  const write = (buf) => new Promise((resolve, reject) => {
    res.write(buf, (err) => (err ? reject(err) : resolve()));
  });

  for (let i = 0; i < files.length; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const data = await fs.promises.readFile(files[i].path);
    const name = Buffer.from(names[i], 'utf8');
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // имена в UTF-8
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    // eslint-disable-next-line no-await-in-loop
    await write(Buffer.concat([local, name, data]));

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(0, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(day, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([entry, name]));

    offset += 30 + name.length + data.length;
  }

  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  await write(Buffer.concat([centralBuf, end]));
  res.end();
}

module.exports = { writeZip, crc32 };
