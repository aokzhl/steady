const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
config.watchFolders.push(
  path.resolve(__dirname, '../../../design/steady-focus/shadcn-prototype/src'),
)
module.exports = config
