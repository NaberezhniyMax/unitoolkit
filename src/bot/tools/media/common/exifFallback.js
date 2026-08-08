const fs = require('fs/promises');
const path = require('path');
const exifr = require('exifr');
const piexif = require('piexifjs');

/**
 * ExifTool — самый универсальный инструмент (поддерживает десятки форматов и полей),
 * поэтому остаётся основным движком. Но это system-бинарник, который не всегда есть
 * на хостинге (Fly.io/Oracle без явной установки apt-пакета libimage-exiftool-perl).
 * Этот модуль — pure-JS фоллбэк на чистых npm-пакетах (exifr/piexifjs), без нативных
 * зависимостей и системных бинарников, чтобы Remove/Change/View Metadata работали
 * даже когда exiftool не установлен. Полноценной заменой не является: пишущие функции
 * поддерживают только JPEG (это ограничение формата — EXIF по стандарту "живёт" в
 * JPEG/TIFF-контейнерах; PNG хранит метаданные иначе и piexifjs с ним не работает).
 */

class UnsupportedFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsupportedFormatError';
  }
}

function isJpeg(filePath) {
  return ['.jpg', '.jpeg'].includes(path.extname(filePath).toLowerCase());
}

/**
 * Читает метаданные любого поддерживаемого exifr формата (jpg/png/tiff/heic/webp и др.)
 * и приводит их к тем же ключам, что отдаёт `exiftool -json`, чтобы вызывающий код
 * (mediaProcessor.processMetadata) мог работать одинаково с обоими движками.
 * @param {string} filePath
 */
async function readExifFallback(filePath) {
  const raw = await exifr.parse(filePath, { gps: true }).catch(() => null);
  if (!raw) return {};

  const gps = raw.latitude && raw.longitude ? `${raw.latitude}, ${raw.longitude}` : undefined;

  return {
    FileType: path.extname(filePath).replace('.', '').toUpperCase(),
    ImageWidth: raw.ImageWidth || raw.ExifImageWidth,
    ImageHeight: raw.ImageHeight || raw.ExifImageHeight,
    XResolution: raw.XResolution,
    YResolution: raw.YResolution,
    ColorSpace: raw.ColorSpace,
    BitDepth: raw.BitsPerSample,
    CreateDate: raw.CreateDate ? new Date(raw.CreateDate).toISOString() : undefined,
    DateTimeOriginal: raw.DateTimeOriginal ? new Date(raw.DateTimeOriginal).toISOString() : undefined,
    GPSPosition: gps,
    ...raw,
  };
}

/**
 * Удаляет весь EXIF из JPEG (piexifjs умеет только JPEG — см. класс-комментарий выше).
 * @param {string} inputPath
 * @param {string} outputPath
 */
async function stripExifFallback(inputPath, outputPath) {
  if (!isJpeg(inputPath)) {
    throw new UnsupportedFormatError(
      'Без ExifTool на сервере полная очистка метаданных поддерживается только для JPEG.',
    );
  }
  const jpegData = (await fs.readFile(inputPath)).toString('binary');
  const stripped = piexif.remove(jpegData);
  await fs.writeFile(outputPath, Buffer.from(stripped, 'binary'));
}

/**
 * Записывает базовые поля Author/Copyright/Description/Comment в JPEG через piexifjs.
 * @param {string} inputPath
 * @param {string} outputPath
 */
async function writeBasicExifFallback(inputPath, outputPath) {
  if (!isJpeg(inputPath)) {
    throw new UnsupportedFormatError(
      'Без ExifTool на сервере запись метаданных поддерживается только для JPEG.',
    );
  }

  const jpegData = (await fs.readFile(inputPath)).toString('binary');
  let exifObj;
  try {
    exifObj = piexif.load(jpegData);
  } catch (err) {
    exifObj = { '0th': {}, Exif: {}, GPS: {}, Interop: {}, '1st': {}, thumbnail: null };
  }

  exifObj['0th'][piexif.ImageIFD.Artist] = 'Toolkit';
  exifObj['0th'][piexif.ImageIFD.Copyright] = 'Toolkit';
  exifObj['0th'][piexif.ImageIFD.ImageDescription] = 'Processed by Toolkit';
  exifObj.Exif[piexif.ExifIFD.UserComment] = 'Processed by Toolkit';

  const exifBytes = piexif.dump(exifObj);
  const withExif = piexif.insert(exifBytes, jpegData);
  await fs.writeFile(outputPath, Buffer.from(withExif, 'binary'));
}

module.exports = { readExifFallback, stripExifFallback, writeBasicExifFallback, UnsupportedFormatError };
