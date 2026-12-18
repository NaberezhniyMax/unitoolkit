const path = require('path');
const { createTwoFileMediaTool } = require('../common/twoFileToolFactory');
const { runFfmpeg } = require('../common/mediaProcessor');
const { safeOutputName, overlayPosition } = require('../common/mediaUtils');

async function combine(baseFile, watermarkFile, options = {}) {
  const outputName = safeOutputName(baseFile.fileName, '.jpg');
  const outputPath = path.join(baseFile.workDir, outputName);

  // Ватермарк уменьшается до 25% ширины основного изображения и ставится в выбранное положение (по умолчанию правый нижний угол)
  await runFfmpeg([
    '-i', baseFile.localPath,
    '-i', watermarkFile.localPath,
    '-filter_complex', `[1:v]scale=iw*0.25:-1[wm];[0:v][wm]overlay=${overlayPosition(options.position)}`,
    '-q:v', '3',
    outputPath,
  ]);

  return { outputPath, outputName };
}

module.exports = createTwoFileMediaTool({
  key: 'watermarkImage',
  toolName: 'media_watermarkImage',
  category: 'images',
  title: '💧 *Watermark*',
  firstMediaType: 'image',
  firstPrompt: '✏️ Пришлите изображение, на которое нужно наложить ватермарк:',
  secondMediaType: 'image',
  secondPrompt: '✏️ Теперь пришлите изображение-ватермарк (будет наложено в правый нижний угол):',
  secondMaxMb: 5,
  outputAs: 'photo',
  combine,
});
