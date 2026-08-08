const developerTools = require('../tools/developer');

function registerDeveloperHandlers(bot) {
  Object.values(developerTools).forEach((tool) => {
    tool.registerActions(bot);
  });
}

module.exports = { registerDeveloperHandlers };
