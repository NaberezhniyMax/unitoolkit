const { spawn } = require('child_process');

/**
 * Ошибка, которую можно безопасно показать пользователю (без стека).
 */
class ToolUnavailableError extends Error {
  constructor(binaryName) {
    super(`Системный компонент "${binaryName}" не установлен на сервере. \n Напиши об этом в Настройки 👉 Feedback`);
    this.name = 'ToolUnavailableError';
    this.binaryName = binaryName;
  }
}

/**
 * Запускает внешний бинарник и дожидается завершения.
 * @param {string} binary - имя команды (soffice, gs, qpdf)
 * @param {string[]} args
 * @param {object} [options] - опции для child_process.spawn (например cwd)
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
function runBinary(binary, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, options);

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      if (err.code === 'ENOENT') {
        reject(new ToolUnavailableError(binary));
      } else {
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`Команда "${binary}" завершилась с кодом ${code}: ${stderr.trim() || stdout.trim()}`));
      }
    });
  });
}

module.exports = { runBinary, ToolUnavailableError };
