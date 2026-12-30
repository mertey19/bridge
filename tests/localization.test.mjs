import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

function translations(language) {
  const source = readFileSync(
    'apps/apple/Localization/' + language + '.lproj/Localizable.strings',
    'utf8',
  )
  const entries = new Map()
  for (const line of source.trim().split(/\r?\n/)) {
    const pair = /^"([^"]+)" = "([^"]+)";$/.exec(line)
    assert.ok(pair, line)
    const [, key, value] = pair
    assert.ok(!entries.has(key), 'Duplicate translation for ' + key)
    assert.deepEqual(key.match(/%@/g), value.match(/%@/g), 'Placeholder mismatch in ' + key)
    entries.set(key, value)
  }
  return entries
}

test('Apple app and share extension · Turkish and English resources match', (context) => {
  const turkish = translations('tr')
  const english = translations('en')
  for (const [key, value] of english) assert.equal(key, value, 'English fallback for ' + key)
  assert.deepEqual(new Set(english.keys()), new Set(turkish.keys()))
  for (const directory of [
    'apps/apple/App',
    'apps/apple/Share',
    'apps/apple/BridgeKit/Sources/BridgeKit',
  ]) {
    for (const file of readdirSync(directory).filter((name) => name.endsWith('.swift'))) {
      const code = readFileSync(directory + '/' + file, 'utf8')
      for (const [, key] of code.matchAll(/String\(localized:\s*"([^"]+)"/g)) {
        assert.ok(turkish.has(key), file + ' · ' + key)
      }
    }
  }
  context.diagnostic(turkish.size + ' matching translation keys. Resource check only.')
})

test('Desktop and mobile web start in English and the Windows installer uses English', () => {
  for (const file of ['apps/desktop/src/index.html', 'apps/web/index.html']) {
    assert.match(readFileSync(file, 'utf8'), /<html lang="en"/)
  }
  const config = JSON.parse(readFileSync('apps/desktop/src-tauri/tauri.windows.conf.json', 'utf8'))
  assert.deepEqual(config.bundle.windows.nsis.languages, ['English'])
  assert.equal(config.bundle.windows.nsis.displayLanguageSelector, false)
  const translations = JSON.parse(readFileSync('apps/desktop/src/tr.json', 'utf8'))
  for (const [key, value] of Object.entries(translations)) {
    assert.ok(key.trim() && value.trim())
    assert.doesNotMatch(key, /[ğşİıÇÖçüö]/)
  }
})
