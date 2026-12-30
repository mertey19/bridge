import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

function translations(language) {
  const source = readFileSync('apps/apple/Localization/' + language + '.lproj/Localizable.strings', 'utf8')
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

test('Apple app and share extension · Turkish and English resources match', (t) => {
  const turkish = translations('tr')
  const english = translations('en')
  assert.deepEqual(new Set(english.keys()), new Set(turkish.keys()))
  for (const dir of ['apps/apple/App', 'apps/apple/Share']) {
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.swift'))) {
      const code = readFileSync(dir + '/' + file, 'utf8')
      for (const [, key] of code.matchAll(/String\(localized:\s*"([^"]+)"/g)) {
        assert.ok(turkish.has(key), file + ' · ' + key)
      }
    }
  }
  t.diagnostic(turkish.size + ' matching translation keys. Resource check only.')
})
