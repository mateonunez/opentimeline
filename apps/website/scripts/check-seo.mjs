// Runs after `next build`: fails the build when the exported site loses what search engines and link previews need.
// It reads the same SITE_ORIGIN / SITE_INDEXABLE as the build. Lessons from audits of similar sites are encoded here:
// one canonical per page and none on the 404, no build-time lastmod, no Host line, alt text on every share image.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const out = join(import.meta.dirname, '..', 'out')
const origin = (process.env.SITE_ORIGIN ?? 'http://127.0.0.1:4440').replace(/\/$/, '')
const indexable = process.env.SITE_INDEXABLE === 'true'
const read = (file) => readFileSync(join(out, file), 'utf8')
const all = (html, re) => [...html.matchAll(re)].map((m) => m[1])
const meta = (html, key) => all(html, new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`, 'g'))
const one = (html, key) => {
  const values = meta(html, key)
  assert.equal(values.length, 1, `exactly one ${key}, found ${values.length}`)
  return values[0]
}
const local = (href) => {
  assert.ok(href.startsWith(origin), `${href} is on ${origin}`)
  const file = href.slice(origin.length).split('?')[0]
  assert.ok(existsSync(join(out, file)), `${file} exists in the export`)
}

const home = read('index.html')
assert.match(home, /<html lang="en"/)
const title = all(home, /<title>([^<]*)<\/title>/g)
assert.equal(title.length, 1, 'one <title>')
assert.ok(title[0].length <= 65, `title fits a result line (${title[0].length})`)
const description = one(home, 'description')
assert.ok(
  description.length >= 70 && description.length <= 160,
  `description is 70–160 characters (${description.length})`,
)
assert.equal(one(home, 'robots'), indexable ? 'index, follow' : 'noindex, nofollow')
assert.deepEqual(
  all(home, /<link rel="canonical" href="([^"]*)"/g).map((href) => href.replace(/\/$/, '')),
  [origin],
)
assert.equal(all(home, /<h1[\s>]/g).length, 1, 'one h1')
for (const key of ['og:title', 'og:description', 'og:url', 'og:type', 'og:site_name', 'og:image:alt', 'twitter:card'])
  one(home, key)
local(one(home, 'og:image'))
local(one(home, 'twitter:image'))
one(home, 'twitter:image:alt')
local(one(home, 'og:video'))
assert.equal(one(home, 'og:video:type'), 'video/mp4')
one(home, 'og:video:width')

const ld = JSON.parse(all(home, /<script type="application\/ld\+json">(.*?)<\/script>/gs)[0])
const types = ld['@graph'].map((node) => node['@type'])
for (const type of ['WebSite', 'SoftwareApplication', 'SoftwareSourceCode', 'VideoObject', 'FAQPage'])
  assert.ok(types.includes(type), `JSON-LD has ${type}`)
const video = ld['@graph'].find((node) => node['@type'] === 'VideoObject')
local(video.contentUrl)
local(video.thumbnailUrl)

const missing = read('404.html')
assert.equal(meta(missing, 'robots').filter((v) => v.includes('noindex')).length >= 1, true, '404 is noindex')
assert.ok(!meta(missing, 'robots').some((v) => v.startsWith('index')), '404 never says index')
assert.equal(all(missing, /<link rel="canonical" href="([^"]*)"/g).length, 0, '404 has no canonical')

const robots = read('robots.txt')
assert.doesNotMatch(robots, /^Host:/m, 'no Host line')
assert.equal(/^Sitemap: /m.test(robots), indexable, 'sitemap listed only when indexable')

const sitemap = read('sitemap.xml')
assert.deepEqual(
  all(sitemap, /<loc>([^<]*)<\/loc>/g).map((href) => href.replace(/\/$/, '')),
  [origin],
)
assert.doesNotMatch(sitemap, /<lastmod>/, 'no build-time lastmod')
local(all(sitemap, /<video:content_loc>([^<]*)</g)[0])
assert.match(read('llms.txt'), /^# OpenTimeline\n/)

console.log(`SEO checks passed for ${origin} (${indexable ? 'indexable' : 'noindex'}).`)
