const { createWorker } = require('tesseract.js');

/**
 * Создаёт воркер Tesseract так, чтобы сбой загрузки не ронял бота и не вешал задачу.
 *
 * По умолчанию (без errorHandler) tesseract.js бросает Error прямо из обработчика события воркера:
 * это необработанное исключение, процесс бота падает (так бывает, когда не скачались языковые данные).
 * Если errorHandler просто проглотить, промис createWorker не завершается никогда - задача висит в
 * "processing" и занимает слот очереди. Поэтому ошибка воркера превращается в отказ промиса.
 */
function createOcrWorker(language) {
  let rejectOnError;
  const failed = new Promise((_, reject) => { rejectOnError = reject; });
  failed.catch(() => {}); // если воркер успешно создался, отказ уже не нужен и не должен быть "необработанным"

  const creating = createWorker(language, 1, {
    errorHandler: (err) => {
      console.error('Tesseract worker error:', err);
      rejectOnError(new Error('Не удалось запустить распознавание текста (не загрузились языковые данные). Попробуйте позже.'));
    },
  });
  creating.catch(() => {});

  return Promise.race([creating, failed]);
}

module.exports = { createOcrWorker };
