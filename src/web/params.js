// Серверная валидация параметров инструмента по описанию из catalog.json.
// Неизвестные ключи отбрасываются, значения приводятся к допустимым - в раннеры и ffmpeg
// не попадает ничего, что не предусмотрено каталогом.
function sanitizeParams(tool, raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const result = {};

  for (const def of tool.params || []) {
    const value = input[def.key];

    if (def.type === 'options') {
      const allowed = def.options.map((o) => o.v);
      result[def.key] = allowed.includes(String(value)) ? String(value) : String(def.def);
    } else if (def.type === 'range') {
      const n = Number(value);
      result[def.key] = Number.isFinite(n) ? String(Math.min(def.max, Math.max(def.min, Math.round(n)))) : String(def.def);
    } else if (def.type === 'toggle') {
      result[def.key] = typeof value === 'boolean' ? value : Boolean(def.def);
    } else if (def.type === 'combo') {
      const text = String(value ?? def.def ?? '').trim().slice(0, 40);
      result[def.key] = text || String(def.def ?? '');
    } else {
      const limit = def.secret ? 128 : 300;
      result[def.key] = String(value ?? def.def ?? '').slice(0, limit);
    }
  }
  return result;
}

module.exports = { sanitizeParams };
