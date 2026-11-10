import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isTyping, type KeyboardLayout, triageAction, triageHelp } from '../apps/web/lib/keyboard-triage.ts'

const card = { tagName: 'ARTICLE' }
const act = (layout: KeyboardLayout, key: string, context = {}, press = {}) =>
  triageAction(layout, { key, ...press }, { target: card, ...context })

test('QWERTY moves with j/k and marks read with e', () => {
  assert.equal(act('qwerty', 'j'), 'next')
  assert.equal(act('qwerty', 'k'), 'previous')
  assert.equal(act('qwerty', 'e'), 'read-next')
  assert.equal(act('qwerty', 'n'), null)
  assert.equal(act('qwerty', 'm'), null)
})

test('Colemak moves with n/e, marks read with m, and keeps every other letter', () => {
  assert.equal(act('colemak', 'n'), 'next')
  assert.equal(act('colemak', 'e'), 'previous')
  assert.equal(act('colemak', 'm'), 'read-next')
  assert.equal(act('colemak', 'j'), null)
  assert.equal(act('colemak', 'k'), null)
  for (const layout of ['qwerty', 'colemak'] as const)
    assert.deepEqual(
      ['o', 'Enter', 's', 'l', 'r', 'a', '/', 'g'].map((key) => act(layout, key)),
      ['open', 'open', 'save', 'like', 'reply', 'ask', 'search', 'go'],
    )
})

test('g then f, s or h goes somewhere; any other key cancels', () => {
  for (const layout of ['qwerty', 'colemak'] as const) {
    assert.equal(act(layout, 'f', { afterGo: true }), 'go-following')
    assert.equal(act(layout, 's', { afterGo: true }), 'go-saved')
    assert.equal(act(layout, 'h', { afterGo: true }), 'go-home')
    assert.equal(act(layout, 'j', { afterGo: true }), null)
  }
})

test('typing, modifiers and open dialogs or menus switch shortcuts off', () => {
  for (const target of [
    { tagName: 'INPUT' },
    { tagName: 'TEXTAREA' },
    { tagName: 'SELECT' },
    { isContentEditable: true },
  ])
    assert.equal(act('qwerty', 'j', { target }), null)
  assert.equal(isTyping({ tagName: 'BUTTON' }), false)
  assert.equal(isTyping(null), false)
  for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'])
    assert.equal(act('qwerty', 's', {}, { [modifier]: true }), null)
  assert.equal(act('qwerty', '?', {}, { shiftKey: true }), 'help', 'Shift is how ? is typed')
  assert.equal(act('qwerty', '?', {}, { metaKey: true }), null)
  assert.equal(act('colemak', 'n', { blocked: true }), null)
})

test('Enter keeps its native meaning on links and buttons', () => {
  for (const tagName of ['A', 'BUTTON', 'SUMMARY']) assert.equal(act('qwerty', 'Enter', { target: { tagName } }), null)
  assert.equal(act('qwerty', 'o', { target: { tagName: 'A' } }), 'open')
})

test('the help lists the keys of the active layout', () => {
  const keys = (layout: KeyboardLayout) =>
    Object.fromEntries(triageHelp(layout).flatMap((group) => group.rows.map((row) => [row.label, row.keys])))
  assert.deepEqual(keys('qwerty')['Next card'], ['j'])
  assert.deepEqual(keys('qwerty')['Mark read and next'], ['e'])
  assert.deepEqual(keys('colemak')['Next card'], ['n'])
  assert.deepEqual(keys('colemak')['Previous card'], ['e'])
  assert.deepEqual(keys('colemak')['Mark read and next'], ['m'])
  assert.deepEqual(keys('colemak').Open, ['o', 'Enter'])
  assert.deepEqual(keys('colemak').Following, ['g f'])
})
