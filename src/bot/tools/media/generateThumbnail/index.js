const path = require('path');
const { createTwoFileMediaTool } = require('../common/twoFileToolFactory');
const { runFfmpeg } = require('../common/mediaProcessor');
const { safeOutputName } = require('../common/mediaUtils');

async function combine(videoFile, photoFile) {
  const outputName = safeOutputName(videoFile.fileName, '.mp4');
  const outputPath = path.join(videoFile.workDir, outputName);

  // Прикладываем присланное фото как обложку (attached_pic) без перекодирования видео
  await runFfmpeg([
    '-i', videoFile.localPath,
    '-i', photoFile.localPath,
    '-map', '0',
    '-map', '1',
    '-c', 'copy',
    '-c:v:1', 'mjpeg',
    '-disposition:v:1', 'attached_pic',
    outputPath,
  ]);

  return { outputPath, outputName };
}

module.exports = createTwoFileMediaTool({
  key: 'generateThumbnail',
  toolName: 'media_generateThumbnail',
  category: 'video',
  title: '📸 *Generate Thumbnail*',
  firstMediaType: 'video',
  firstPrompt: '✏️ Пришлите видео, для которого нужно задать превью:',
  secondMediaType: 'image',
  secondPrompt: '✏️ Теперь пришлите фото, которое станет превью (обложкой) видео:',
  outputAs: 'video',
  combine,
});
