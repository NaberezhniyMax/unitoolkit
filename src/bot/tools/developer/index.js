const hashGenerator = require('./hashGenerator');
const uuidGenerator = require('./uuidGenerator');
const base64Tool = require('./base64Tool');
const passwordGenerator = require('./passwordGenerator');
const timestampConverter = require('./timestampConverter');
const caesarTool = require('./caesarTool');
const jwtDecoder = require('./jwtDecoder');
const codeInsight = require('./codeInsight');

// Ключи должны совпадать с TOOL_NAME внутри каждого модуля —
// именно по этому ключу textInputRouter находит нужный обработчик текста
module.exports = {
  hashGenerator,
  uuidGenerator,
  base64Tool,
  passwordGenerator,
  timestampConverter,
  caesarTool,
  jwtDecoder,
  codeInsight,
};
