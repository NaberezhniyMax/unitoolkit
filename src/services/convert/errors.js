// Вид ошибки определяет, что делать цепочке провайдеров (см. index.js):
//   exhausted - лимит/кредиты провайдера кончились: надолго пропускаем его и идём к следующему;
//   temporary - 429 по частоте, 5xx, сеть, таймаут: ненадолго пропускаем и идём к следующему;
//   auth      - ключ не принят: пропускаем на час (и громко пишем в лог, это ошибка настройки);
//   rejected  - провайдер не смог обработать именно этот файл: провайдер исправен, пробуем следующий.
class ProviderError extends Error {
  constructor(message, kind = 'temporary', status = 0) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = status;
  }
}

module.exports = { ProviderError };
