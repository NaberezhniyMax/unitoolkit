const { createSplitAtSecondTool } = require('../common/splitAtSecondFactory');

module.exports = createSplitAtSecondTool({
  key: 'trimVideo',
  toolName: 'media_trimVideo',
  category: 'video',
  mediaType: 'video',
  title: '✂ *Trim Video*',
  promptText: '✏️ Пришли секунду, на которой нужно разделить видеофайл:',
  outputExtension: '.mp4',
  outputAs: 'video',
  buildBeforeArgs: (input, output, second) => [
    '-i', input, '-t', String(second), '-c', 'copy', output,
  ],
  buildAfterArgs: (input, output, second) => [
    '-ss', String(second), '-i', input, '-c', 'copy', output,
  ],
});
