const { createMediaTool } = require('../common/mediaToolFactory');
const { MEDIA_TOOL_DEFINITIONS } = require('../definitions');

module.exports = createMediaTool(MEDIA_TOOL_DEFINITIONS.changeImageMetadata);
