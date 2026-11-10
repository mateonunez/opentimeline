import assert from 'node:assert/strict'
import { test } from 'node:test'
import { avatarIdentity } from '../apps/web/lib/avatar.ts'

test('portraits keep actor identity stable across names and independently seeded for each instance', () => {
  const first = avatarIdentity('actor-one', 'Maya Rossi')
  assert.deepEqual(avatarIdentity('actor-one', 'Maya Rossi'), first)
  const renamed = avatarIdentity('actor-one', 'New Name')
  assert.equal(renamed.seed, first.seed)
  assert.equal(renamed.background, first.background)
  assert.equal(renamed.initials, 'NN')
  assert.notEqual(avatarIdentity('actor-two', 'Maya Rossi').seed, first.seed)
  assert.equal(first.initials, 'MR')
  assert.equal(avatarIdentity('id', '  Élodie   王  ').initials, 'É王')
  assert.equal(avatarIdentity('id', '𐐀name Smith').initials, '𐐀S')
  assert.equal(avatarIdentity('id', 'ß surname').initials.length, 2)
  assert.equal(avatarIdentity('id', '  ').initials, '')
})

test('portrait palettes retain readable initials on their actual surface', () => {
  function luminance(hex: string) {
    const channels = hex
      .slice(1)
      .match(/../g)!
      .map((part) => {
        const value = Number.parseInt(part, 16) / 255
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
      })
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
  }
  const seen = new Set<string>()
  for (let i = 0; i < 100; i++) {
    const { background, foreground } = avatarIdentity(`actor-${i}`, 'Readable Name')
    seen.add(background)
    // Both decorative shapes can overlap beneath the initials (8% ink each).
    const shaded = `#${[1, 3, 5]
      .map((offset) => {
        const surface = Number.parseInt(background.slice(offset, offset + 2), 16)
        const ink = Number.parseInt(foreground.slice(offset, offset + 2), 16)
        return Math.round(surface * 0.92 ** 2 + ink * (1 - 0.92 ** 2))
          .toString(16)
          .padStart(2, '0')
      })
      .join('')}`
    for (const surface of [background, shaded]) {
      const ratio = (luminance(surface) + 0.05) / (luminance(foreground) + 0.05)
      assert.ok(ratio >= 4.5, `${surface} / ${foreground}: ${ratio}`)
    }
  }
  assert.equal(seen.size, 8)
})
