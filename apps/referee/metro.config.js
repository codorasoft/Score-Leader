// The app bundles the shared rules in packages/core (pure TypeScript, no dependencies) from outside this folder.
// Only that folder is added: Metro must not see the web app or the root node_modules.
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../../packages/core')]

module.exports = config
