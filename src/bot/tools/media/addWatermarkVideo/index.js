const path = require('path');
const { createTwoFileMediaTool } = require('../common/twoFileToolFactory');
const { runFfmpeg } = require('../common/mediaProcessor');
const { safeOutputName, overlayPosition } = require('../common/mediaUtils');

async function combine(videoFile, watermarkFile, options = {}) {
  const outputName = safeOutputName(videoFile.fileName, '.mp4');
  const outputPath = path.join(videoFile.workDir, outputName);

  // Ватермарк уменьшается до 20% ширины видео и ставится в выбранное положение (по умолчанию правый нижний угол)
  await runFfmpeg([
    '-i', videoFile.localPath,
    '-i', watermarkFile.localPath,
    '-filter_complex', `[1:v]scale=iw*0.2:-1[wm];[0:v][wm]overlay=${overlayPosition(options.position)}`,
    '-c:a', 'copy',
    outputPath,
  ]);

  return { outputPath, outputName };
}

module.exports = createTwoFileMediaTool({
  key: 'addWatermarkVideo',
  toolName: 'media_addWatermarkVideo',
  category: 'video',
  title: '💧 *Add Watermark*',
  firstMediaType: 'video',
  firstPrompt: '✏️ Пришлите видео, на которое нужно наложить ватермарк:',
  secondMediaType: 'image',
  secondPrompt: '✏️ Теперь пришлите изображение-ватермарк (будет наложено в правый нижний угол):',
  secondMaxMb: 5,
  outputAs: 'video',
  combine,
});
