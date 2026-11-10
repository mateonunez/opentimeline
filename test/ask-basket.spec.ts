import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { addToBasket, askMessage, basketSources, quoteMarkdown, restoreBasket } from '../apps/web/lib/ask-basket.ts'

const a = randomUUID(),
  b = randomUUID()

test('the basket keeps each piece once, normalizes it and holds at most fifteen', () => {
  let items = addToBasket([], { eventId: a.toUpperCase(), quote: '  Build 214\r\n\n\n\nfailed  ' })
  assert.deepEqual(items, [{ eventId: a, quote: 'Build 214\n\nfailed' }])
  assert.equal(addToBasket(items, { eventId: a, quote: 'Build 214\n\nfailed' }), items, 'a repeat is ignored')
  items = addToBasket(items, { eventId: a })
  items = addToBasket(items, { eventId: b, quote: '   ' })
  assert.deepEqual(items.slice(1), [{ eventId: a }, { eventId: b }], 'a blank quote is the whole contribution')
  assert.deepEqual(basketSources(items), [a, b])
  assert.equal(addToBasket(items, { eventId: 'not-a-uuid' }), items)
  const long = addToBasket([], { eventId: a, quote: 'x'.repeat(900) })[0].quote ?? ''
  assert.equal(long.length, 500)
  assert.ok(long.endsWith('…'))
  const full = Array.from({ length: 20 }, () => randomUUID()).reduce(
    (all, id) => addToBasket(all, { eventId: id }),
    items,
  )
  assert.equal(full.length, 15)
})

test('a restored basket drops anything that is not a valid piece', () => {
  assert.deepEqual(restoreBasket('[]'), [])
  assert.deepEqual(restoreBasket([{ eventId: a, quote: 7 }, null, { eventId: 'x' }, { eventId: a }, { quote: 'q' }]), [
    { eventId: a },
  ])
})

test('the message asks first, then quotes each selection with its author', () => {
  const authors = new Map([[a, { id: a, name: 'Maya [QA]' }]])
  const message = askMessage(
    '  Why did these fail?  ',
    [{ eventId: a, quote: 'Build 214 failed\n\non Android' }, { eventId: b }],
    authors,
  )
  assert.equal(
    message,
    `Why did these fail?\n\n> Build 214 failed\n>\n> on Android\n>\n> — [Maya \\[QA\\]](timeline://people/${a})`,
  )
  assert.equal(quoteMarkdown('No author'), '> No author')
})
