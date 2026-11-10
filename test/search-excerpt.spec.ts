import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { SearchExcerpt } from '../apps/web/components/search-excerpt.ts'
import { balancedExcerpt, searchExcerptParts } from '../apps/web/lib/search-excerpt.ts'

test('excerpts highlight literal positive words/phrases without treating user text as regex or markup', () => {
  const text = 'Aurora billing — café C++ <script> kept as text.'
  const parts = searchExcerptParts(text, '"Aurora billing" OR café C++ -kept')
  assert.deepEqual(
    parts.filter((p) => p.match).map((p) => p.text),
    ['Aurora billing', 'café', 'C++'],
  )
  assert.equal(parts.map((p) => p.text).join(''), text)
  assert.deepEqual(searchExcerptParts(text, '-billing OR'), [{ text, match: false }])
  assert.deepEqual(searchExcerptParts(text, '['), [{ text, match: false }])
})

test('Markdown search excerpts retain emphasis and literal query highlights without active links or media', () => {
  const { renderToStaticMarkup } = createRequire(new URL('../apps/web/package.json', import.meta.url))(
    'react-dom/server',
  )
  const html = renderToStaticMarkup(
    SearchExcerpt({
      text: '**What changed**\n\n- [Timeline](https://example.com) and `C++`\n\n![pixel](https://tracking.invalid/image)\n\n<script>unsafe()</script>',
      query: 'Timeline C++',
      markdown: true,
    }),
  )
  assert.ok(html.includes('<strong>What changed</strong>'))
  assert.ok(html.includes('<mark>Timeline</mark>'))
  assert.ok(html.includes('<code><mark>C++</mark></code>'))
  for (const forbidden of ['**What changed**', '<a ', '<img', '<script', 'tracking.invalid', 'unsafe()'])
    assert.ok(!html.includes(forbidden), forbidden)
  const plain = renderToStaticMarkup(SearchExcerpt({ text: '**literal** C++ <script>', query: 'C++' }))
  assert.ok(plain.includes('**literal**'))
  assert.ok(plain.includes('&lt;script&gt;'))
})

test('an excerpt cut out of Markdown drops the unpaired halves the cut left behind', () => {
  assert.equal(
    balancedExcerpt('This phase follows the [suggested/required acceptance story'),
    'This phase follows the suggested/required acceptance story',
  )
  assert.equal(balancedExcerpt('cut](https://example.com/a) and more'), 'cut and more')
  assert.equal(balancedExcerpt('playing here.** Then **bold** stays.'), 'playing here. Then **bold** stays.')
  assert.equal(balancedExcerpt('acceptance.  **The im'), 'acceptance.  The im')
  assert.equal(balancedExcerpt('run `pnpm verify` then `pnpm'), 'run `pnpm verify` then pnpm')
  assert.equal(balancedExcerpt('**Complete** and [a link](https://example.com).'), '**Complete** and a link.')
})

test('an excerpt joins table cells and drops heading and quote markers', () => {
  assert.equal(
    balancedExcerpt('# App-profile audit | Unit tests | claims |\n|---|:---:|\n| Controller | Every'),
    'App-profile audit · Unit tests · claims · Controller · Every',
  )
  assert.equal(balancedExcerpt('> quoted ## Next step, issue #39 stays'), 'quoted Next step, issue #39 stays')
})

test('a highlighted word also marks the forms search found for it, while a quoted phrase stays literal', () => {
  const marked = (text: string, query: string) =>
    searchExcerptParts(text, query)
      .filter((p) => p.match)
      .map((p) => p.text)
  assert.deepEqual(marked('One profile, two profiles.', 'profiles'), ['profile', 'profiles'])
  assert.deepEqual(marked('Rockets lobby: the rocket sprite.', 'rockets'), ['Rockets', 'rocket'])
  assert.deepEqual(marked('Merged dde8731 and PR #112.', 'dde873 #112'), ['dde8731', '112'])
  assert.deepEqual(marked('lobby panic and panic lobby', '"lobby panic"'), ['lobby panic'])
})

test('short words mark nothing beside longer ones, only themselves alone, and never inside another word', () => {
  const marked = (text: string, query: string) =>
    searchExcerptParts(text, query)
      .filter((p) => p.match)
      .map((p) => p.text)
  assert.deepEqual(marked('A player panics in a race.', 'a player'), ['player'])
  assert.deepEqual(marked('Evidence and release gates and more.', 'release and gates'), ['release', 'gates'])
  assert.deepEqual(marked('Run QA on a qa-17 build.', 'qa'), ['QA', 'qa'])
  assert.deepEqual(marked('rematch and matchJoin', 'match'), ['matchJoin'])
})
