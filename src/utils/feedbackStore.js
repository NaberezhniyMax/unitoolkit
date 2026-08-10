const { readJson, writeJson } = require('./dataStore');

const FILE_NAME = 'feedback.json';
const MAX_ENTRIES = 500;

function loadFeedback() {
  return readJson(FILE_NAME, []);
}

function addFeedback({ userId, username, firstName, text }) {
  const entries = loadFeedback();
  entries.push({
    userId,
    username: username || null,
    firstName: firstName || null,
    text,
    createdAt: new Date().toISOString(),
  });

  const trimmed = entries.slice(-MAX_ENTRIES);
  writeJson(FILE_NAME, trimmed);
}

function getRecentFeedback(limit = 15) {
  return loadFeedback().slice(-limit).reverse();
}

function getFeedbackCount() {
  return loadFeedback().length;
}

module.exports = { addFeedback, getRecentFeedback, getFeedbackCount };
