import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commandScore, groupCommands, isPaletteKey, rankCommands } from '../apps/web/lib/command-palette.ts'

const commands = [
  { id: 'home', group: 'Pages', label: 'Timeline' },
  { id: 'inbox', group: 'Pages', label: 'Following' },
  { id: 'people', group: 'Pages', label: 'Folks' },
  { id: 'space-qa', group: 'Spaces', label: 'QA & Farm', keywords: 'qa-farm space' },
  { id: 'space-cafe', group: 'Spaces', label: 'Café', keywords: 'cafe space' },
  { id: 'new-post', group: 'Actions', label: 'New post', keywords: 'compose write story' },
  { id: 'settings-keyboard', group: 'Settings', label: 'Keyboard', keywords: 'settings' },
  { id: 'settings-access', group: 'Settings', label: 'Folks & access', keywords: 'settings' },
]
const ids = (query: string) => rankCommands(commands, query).map((command) => command.id)

test('an empty query lists every command in its given order', () => {
  assert.deepEqual(
    ids(''),
    commands.map((command) => command.id),
  )
  assert.deepEqual(
    ids('   '),
    commands.map((command) => command.id),
  )
})

test('a label that starts with the query beats a word inside it, which beats a match anywhere', () => {
  assert.deepEqual(ids('folks'), ['people', 'settings-access'])
  assert.deepEqual(ids('access'), ['settings-access'])
  assert.ok(commandScore({ label: 'Folks' }, 'fo') > commandScore({ label: 'New folks' }, 'fo'))
  assert.ok(commandScore({ label: 'New folks' }, 'fo') > commandScore({ label: 'Info' }, 'fo'))
})

test('keywords and several typed words find a command, case and accents aside', () => {
  assert.deepEqual(ids('compose'), ['new-post'])
  assert.deepEqual(ids('settings key'), ['settings-keyboard'])
  assert.deepEqual(ids('CAFE'), ['space-cafe'])
  assert.deepEqual(ids('qa-farm'), ['space-qa'])
})

test('letters in order are the last resort, and nothing else matches', () => {
  assert.deepEqual(ids('flwng'), ['inbox'])
  assert.deepEqual(ids('zzz'), [])
  assert.equal(commandScore({ label: 'Timeline' }, 'enil'), 0)
})

test('groups follow their best command, and the flat order matches the groups', () => {
  const groups = groupCommands(rankCommands(commands, 'fo'))
  assert.deepEqual(
    groups.map((group) => group.name),
    ['Pages', 'Settings'],
  )
  assert.deepEqual(
    groups.flatMap((group) => group.items.map((item) => item.id)),
    ['inbox', 'people', 'settings-access'],
  )
  // Settings is listed after Actions, but its best match ranks higher, so its group comes first.
  assert.deepEqual(
    groupCommands(rankCommands(commands, 'c')).map((group) => group.name),
    ['Spaces', 'Settings', 'Actions'],
  )
})

test('⌘K or Ctrl+K opens the palette; Shift or Alt leaves the keys to others', () => {
  assert.equal(isPaletteKey({ key: 'k', metaKey: true }), true)
  assert.equal(isPaletteKey({ key: 'K', ctrlKey: true }), true)
  assert.equal(isPaletteKey({ key: 'k' }), false)
  assert.equal(isPaletteKey({ key: 'k', metaKey: true, shiftKey: true }), false)
  assert.equal(isPaletteKey({ key: 'k', ctrlKey: true, altKey: true }), false)
  assert.equal(isPaletteKey({ key: 'j', metaKey: true }), false)
})
