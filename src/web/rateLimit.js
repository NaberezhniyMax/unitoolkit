// Простейший лимитер "скользящее окно" в памяти процесса (для одного инстанса бота этого достаточно).
function rateLimit({ windowMs, max, key, message = 'Слишком много запросов.' }) {
  const hits = new Map();

  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    hits.forEach((list, k) => {
      while (list.length && list[0] < cutoff) list.shift();
      if (!list.length) hits.delete(k);
    });
  }, windowMs);
  timer.unref();

  return (req, res, next) => {
    const id = key(req);
    const nowTs = Date.now();
    const list = hits.get(id) || [];
    while (list.length && list[0] < nowTs - windowMs) list.shift();
    if (list.length >= max) {
      res.setHeader('Retry-After', Math.ceil(windowMs / 1000));
      return res.status(429).json({ error: 'rate_limited', message });
    }
    list.push(nowTs);
    hits.set(id, list);
    return next();
  };
}

module.exports = { rateLimit };
