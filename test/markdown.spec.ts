import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { citationId } from '@opentimeline/events'
import { MarkdownText } from '../apps/web/components/markdown.ts'

const { renderToStaticMarkup } = createRequire(new URL('../apps/web/package.json', import.meta.url))('react-dom/server')
const render = (text: string) => renderToStaticMarkup(MarkdownText({ text }))
test('Markdown renders semantic headings, lists, emphasis, code, links and GFM tables', () => {
  const html = render(
    '# Daily update\n\n- **Done:** `local`\n- [Source](https://example.com)\n\n> Evidence\n\n| Check | State |\n| --- | --- |\n| API | Pass |\n\n- [x] Readback',
  )
  for (const expected of [
    '<h2>Daily update</h2>',
    '<ul>',
    '<strong>Done:</strong>',
    '<code>local</code>',
    'href="https://example.com"',
    '<blockquote>',
    '<table>',
    '<th scope="col">Check</th>',
    'Completed task',
  ])
    assert.ok(html.includes(expected), expected)
  assert.ok(!html.includes('<h1>'))
})
test('untrusted Markdown cannot execute HTML, load images or create unsafe links', () => {
  const html = render(
    '<script>alert(1)</script>\n\n<img src="https://tracking.invalid/pixel" onerror="alert(1)">\n\n![Evidence](https://tracking.invalid/image)\n\n[unsafe](javascript:alert%281%29)\n\n[secret](https://user:password@example.com)\n\n```html\n<script>inert</script>\n```',
  )
  for (const forbidden of [
    '<script',
    '<img',
    'src=',
    'onerror=',
    'href="javascript:',
    'href="https://user:',
    '<iframe',
  ])
    assert.ok(!html.includes(forbidden), forbidden)
  assert.ok(html.includes('[Image: Evidence]'))
  assert.ok(html.includes('&lt;script&gt;inert&lt;/script&gt;'))
})
test('a mention links to one exact local contributor without loading a remote URL', () => {
  const id = '12345678-1234-1234-1234-123456789abc'
  const html = render(`[@Builder](timeline://people/${id}) [bad](timeline://people/${id}/other)`)
  assert.ok(html.includes(`href="/folks/${id}"`))
  assert.ok(html.includes('inline-mention'))
  assert.ok(!html.includes('href="timeline:'))
  assert.ok(!html.includes('target="_blank"'))
})

test('a citation links to the exact Timeline contribution and rejects other relative paths', () => {
  const exact = '/events/12345678-1234-1234-1234-123456789abc'
  const html = render(
    `[Evidence](${exact}) [redirect](${exact}?next=/settings) [traversal](/events/../settings) [host](//example.com${exact})`,
  )
  assert.ok(html.includes(`<a href="${exact}">Evidence</a>`))
  assert.equal((html.match(/<a /g) ?? []).length, 1)
})

test('only exact internal and legacy contribution links qualify for a citation lookup', () => {
  const id = '12345678-1234-1234-1234-123456789abc'
  const origin = 'http://127.0.0.1:4430'
  assert.equal(citationId(`/events/${id}`), id)
  assert.equal(citationId(`${origin}/event/${id.toUpperCase()}`, origin), id)
  assert.equal(citationId(`https://unrelated.invalid/events/${id}`, origin), undefined)
  assert.equal(citationId(`/events/${id}?next=/`, origin), undefined)
  assert.equal(citationId(`events/${id}`, origin), undefined)
})
