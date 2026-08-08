const hashGenerator = require('./hashGenerator');
const uuidGenerator = require('./uuidGenerator');
const base64Tool = require('./base64Tool');
const passwordGenerator = require('./passwordGenerator');
const timestampConverter = require('./timestampConverter');
const regexTester = require('./regexTester');
const jwtDecoder = require('./jwtDecoder');

// Ключи должны совпадать с TOOL_NAME внутри каждого модуля —
// именно по этому ключу textInputRouter находит нужный обработчик текста
module.exports = {
  hashGenerator,
  uuidGenerator,
  base64Tool,
  passwordGenerator,
  timestampConverter,
  regexTester,
  jwtDecoder,
};
