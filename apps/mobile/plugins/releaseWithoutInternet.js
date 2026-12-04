const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { withDangerousMod } = require('expo/config-plugins')

const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.INTERNET" tools:node="remove"/>
</manifest>
`

/**
 * Android only. The generated project asks for INTERNET in every build, because a development build loads its code from
 * Metro. The release build does not need it, and without it the system refuses every network connection of the app.
 * A manifest of the release build type is merged last, so this wins over the app's own manifest and the libraries'.
 */
module.exports = function releaseWithoutInternet(config) {
  return withDangerousMod(config, [
    'android',
    (modConfig) => {
      const folder = join(modConfig.modRequest.platformProjectRoot, 'app', 'src', 'release')
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'AndroidManifest.xml'), MANIFEST)
      return modConfig
    },
  ])
}
