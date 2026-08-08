const { createSplitAtSecondTool } = require('../common/splitAtSecondFactory');

module.exports = createSplitAtSecondTool({
  key: 'splitAudio',
  toolName: 'media_splitAudio',
  category: 'audio',
  mediaType: 'audio',
  title: '🔀 *Split Audio*',
  promptText: '✏️ Пришли секунду, на которой нужно разделить аудиофайл:',
  outputExtension: '.mp3',
  outputAs: 'audio',
  buildBeforeArgs: (input, output, second) => [
    '-ss', '0', '-t', String(second), '-i', input, '-codec:a', 'libmp3lame', '-q:a', '2', output,
  ],
  buildAfterArgs: (input, output, second) => [
    '-ss', String(second), '-i', input, '-codec:a', 'libmp3lame', '-q:a', '2', output,
  ],
});
