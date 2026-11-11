// pnpm style:snapshot [web origin] --out <file.json.gz> [--clock <ISO time>] [--page <path>[|compose|ask|shortcuts]]…
//   [--only: just the --page entries, to retake a capture]
// pnpm style:snapshot --diff <before.json.gz> <after.json.gz>
// Records getComputedStyle of every element (and its ::before/::after) on the pages and states a stylesheet change
// can reach, at 1440 and 390px in light and dark, keyed by a DOM path, so a CSS refactor can prove it changed nothing.
// It drives the installed Google Chrome headless over the DevTools protocol, signs in with the owner token file (never
// printed) like ui-check, and reads like the owner: point it at a copy of the database (CONTRIBUTING.md). Animations
// are cancelled and transition/animation properties skipped; hover and focus states are not captured. Pass the same
// --clock to both snapshots so relative times ("5 min ago") render the same text in the browser. The home states use the
// chronological Latest feed: For you ranks per session and every load is a new session, so two runs never match.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'

const main = import.meta.url === pathToFileURL(process.argv[1] ?? '').href
const { positionals, values } = parseArgs({
  args: main ? process.argv.slice(2) : [],
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    clock: { type: 'string' },
    page: { type: 'string', multiple: true, default: [] },
    diff: { type: 'boolean', default: false },
    limit: { type: 'string', default: '200' },
    only: { type: 'boolean', default: false },
  },
})

interface Capture {
  props: string[]
  /** DOM path → index into `values` for each of `props`. */
  elements: Record<string, number[]>
}
export interface Snapshot {
  values: string[]
  captures: Record<string, Capture>
}
// biome-ignore lint/suspicious/noExplicitAny: DevTools protocol replies are untyped JSON.
type Reply = any

const load = async (file: string): Promise<Snapshot> => JSON.parse(gunzipSync(await readFile(file)).toString())

/** Compares two snapshots; returns printable lines and counts. */
export function compare(a: Snapshot, b: Snapshot, limit = 200) {
  const lines: string[] = []
  const counts = { captures: 0, elements: 0, differentElements: 0, differentValues: 0, onlyBefore: 0, onlyAfter: 0 }
  const byCapture: Record<string, number> = {}
  let current = ''
  const note = (line: string) => {
    byCapture[current] = (byCapture[current] ?? 0) + 1
    if (lines.length < limit) lines.push(line)
  }
  for (const key of new Set([...Object.keys(a.captures), ...Object.keys(b.captures)])) {
    current = key
    const before = a.captures[key]
    const after = b.captures[key]
    if (!before || !after) {
      note(`${key}: captured only ${before ? 'before' : 'after'}`)
      continue
    }
    counts.captures++
    const afterProps = new Map(after.props.map((p, i) => [p, i]))
    for (const [path, row] of Object.entries(before.elements)) {
      const other = after.elements[path]
      if (!other) {
        counts.onlyBefore++
        note(`${key} ${path}: only before`)
        continue
      }
      counts.elements++
      let differs = false
      before.props.forEach((prop, i) => {
        const j = afterProps.get(prop)
        const was = a.values[row[i]]
        const now = j === undefined ? undefined : b.values[other[j]]
        if (was === now) return
        differs = true
        counts.differentValues++
        note(`${key} ${path} ${prop}: ${was} → ${now}`)
      })
      if (differs) counts.differentElements++
    }
    for (const path of Object.keys(after.elements))
      if (!before.elements[path]) {
        counts.onlyAfter++
        note(`${key} ${path}: only after`)
      }
  }
  return { lines, counts, byCapture }
}

// Runs in the page: computed styles of every element, values interned so a capture stays small.
const collect = `(() => {
  document.getAnimations().forEach((a) => a.cancel())
  const skip = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'HEAD', 'TITLE', 'NOSCRIPT', 'TEMPLATE'])
  const props = [...getComputedStyle(document.body)].filter((p) => !/^(transition|animation)/.test(p))
  const values = [], index = new Map(), elements = {}
  const intern = (v) => { let i = index.get(v); if (i === undefined) { i = values.length; values.push(v); index.set(v, i) } return i }
  const row = (style) => props.map((p) => intern(style.getPropertyValue(p)))
  const walk = (el, path) => {
    elements[path] = row(getComputedStyle(el))
    for (const pseudo of ['::before', '::after']) {
      const style = getComputedStyle(el, pseudo)
      if (!['none', 'normal'].includes(style.content)) elements[path + pseudo] = row(style)
    }
    const seen = {}
    for (const child of el.children) {
      if (skip.has(child.tagName)) continue
      const tag = child.tagName.toLowerCase()
      seen[tag] = (seen[tag] ?? 0) + 1
      walk(child, path + '>' + tag + ':' + seen[tag])
    }
  }
  walk(document.documentElement, 'html')
  return { props, values, elements }
})()`

const actions: Record<string, string> = {
  compose: `document.querySelector('#compose-home')?.click(), !!document.querySelector('#compose-home')`,
  ask: `document.querySelector('.ask-fab')?.click(), !!document.querySelector('.ask-fab')`,
  shortcuts: `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true })), true`,
}

async function snapshot() {
  assert.ok(values.out, 'Pass --out <file.json.gz>.')
  const web = new URL(positionals[0] ?? 'http://127.0.0.1:4430')
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(web.hostname), 'Snapshots only target loopback.')
  const token = (
    await readFile(
      process.env.TIMELINE_TOKEN_FILE ?? `.local/${process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'}-owner.token`,
      'utf8',
    )
  ).trim()
  const chromePath =
    process.env.CHROME_PATH ??
    (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome')
  const profile = await mkdtemp(join(tmpdir(), 'style-snapshot-'))
  const port = 9300 + Math.floor(Math.random() * 600)
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--hide-scrollbars',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  let target: Reply
  for (let i = 0; i < 50 && !target; i++) {
    await wait(200)
    target = await fetch(`http://127.0.0.1:${port}/json`)
      .then((r) => r.json())
      .then((list: Reply[]) => list.find((t) => t.type === 'page'))
      .catch(() => undefined)
  }
  assert.ok(target, `Chrome did not start (${chromePath}); set CHROME_PATH.`)
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => socket.addEventListener('open', resolve))
  let id = 0
  const pending = new Map<number, (data: Reply) => void>()
  socket.addEventListener('message', (message) => {
    const data = JSON.parse(message.data)
    pending.get(data.id)?.(data)
    pending.delete(data.id)
  })
  const send = (method: string, params: object = {}) =>
    new Promise<Reply>((resolve) => {
      pending.set(++id, resolve)
      socket.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async (expression: string): Promise<Reply> =>
    (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value
  const cookie = (name: string, value: string) =>
    send('Network.setCookie', { name, value, domain: web.hostname, path: '/', httpOnly: name === 'timeline_access' })
  async function open(path: string, width: number, retries = 3): Promise<void> {
    // A blank page first: switching to a phone viewport while the previous page is still live can capture its layout.
    await send('Page.navigate', { url: 'about:blank' })
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 })
    await send('Page.navigate', { url: new URL(path, web).href })
    for (let i = 0; i < 40; i++) {
      await wait(250)
      if ((await evaluate('document.readyState')) === 'complete') break
    }
    await evaluate('Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]).then(() => true)')
    // Video metadata and images resize their boxes when they arrive; capture only after they settle.
    await evaluate(`Promise.race([Promise.all([...document.querySelectorAll('video'), ...document.images]
      .filter((m) => (m.tagName === 'VIDEO' ? m.preload !== 'none' && m.readyState < 1 : !m.complete))
      .map((m) => new Promise((r) => ['loadedmetadata', 'load', 'error'].forEach((e) => m.addEventListener(e, r, { once: true }))))),
      new Promise((r) => setTimeout(r, 10000))]).then(() => true)`)
    await wait(1500)
    // A burst of page loads can meet the per-account request limit; wait it out instead of capturing the notice.
    const notice = await evaluate('document.querySelector(".login-panel h1")?.textContent')
    if (notice === 'Too many requests in a minute.') {
      assert.ok(retries > 0, `${path}: still rate limited`)
      await wait(30000)
      return open(path, width, retries - 1)
    }
  }

  const out: Snapshot & { meta: object } = {
    meta: { web: web.origin, takenAt: new Date().toISOString(), clock: values.clock },
    values: [],
    captures: {},
  }
  const index = new Map<string, number>()
  const intern = (v: string) => {
    let i = index.get(v)
    if (i === undefined) {
      i = out.values.length
      out.values.push(v)
      index.set(v, i)
    }
    return i
  }
  try {
    await send('Network.enable')
    await send('Runtime.enable')
    await send('Page.enable')
    await cookie('timeline_access', token)
    if (values.clock) {
      const now = Date.parse(values.clock)
      assert.ok(Number.isFinite(now), '--clock takes an ISO time.')
      await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `{ const R = Date; globalThis.Date = class extends R { constructor(...a) { super(...(a.length ? a : [${now}])) } static now() { return ${now} } } }`,
      })
    }
    // Discover a story and a profile so the defaults work on any database; --page adds specific ones.
    await open('/latest', 1440)
    const story = await evaluate(
      '(document.querySelector(".live-app article.live-post a[href^=\\"/events/\\"]")||{}).getAttribute?.("href")',
    )
    await open('/folks', 1440)
    const profile = await evaluate(
      '[...document.querySelectorAll(".live-app a[href^=\\"/folks/\\"]")].map((a) => a.getAttribute("href")).find((h) => /^\\/folks\\/[0-9a-f-]{36}$/.test(h))',
    )
    const pages = values.only
      ? values.page
      : [
          '/latest',
          '/latest|compose',
          '/latest|ask',
          '/latest|shortcuts',
          '/latest/following',
          '/following',
          '/saved',
          ...(story ? [story, `${story}|ask`] : []),
          '/folks',
          '/folks/leaderboard',
          ...(profile ? [profile] : []),
          '/spaces',
          '/settings',
          '/settings/capture',
          '/settings/previews',
          '/settings/access',
          '/settings/workspace',
          ...values.page,
        ]
    for (const spec of [...new Set(pages)]) {
      const [path, action] = spec.split('|')
      for (const width of [1440, 390])
        for (const theme of ['light', 'dark']) {
          await cookie('timeline_theme', theme)
          await open(path, width)
          if (action) {
            assert.ok(actions[action], `Unknown state ${action}; use ${Object.keys(actions).join(', ')}.`)
            if (!(await evaluate(actions[action]))) console.warn(`${spec}: nothing to ${action}`)
            await wait(1000)
          }
          const capture = await evaluate(collect)
          assert.ok(capture, `${spec} at ${width}px ${theme}: no capture`)
          const elements: Capture['elements'] = {}
          for (const [p, row] of Object.entries<number[]>(capture.elements))
            elements[p] = row.map((v) => intern(capture.values[v]))
          out.captures[`${spec} @${width} ${theme}`] = { props: capture.props, elements }
          console.log(`${spec} @${width} ${theme}: ${Object.keys(elements).length} elements`)
        }
    }
  } finally {
    socket.close()
    chrome.kill()
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }
  await writeFile(values.out, gzipSync(JSON.stringify(out)))
}

if (main && values.diff) {
  assert.equal(positionals.length, 2, 'Pass two snapshot files to --diff.')
  const { lines, counts, byCapture } = compare(
    await load(positionals[0]),
    await load(positionals[1]),
    Number(values.limit),
  )
  for (const line of lines) console.log(line)
  for (const [key, n] of Object.entries(byCapture)) console.log(`${key}: ${n} differences`)
  console.log(
    `${counts.captures} captures, ${counts.elements} elements compared: ${counts.differentElements} elements with ` +
      `${counts.differentValues} different values; ${counts.onlyBefore} only before, ${counts.onlyAfter} only after.`,
  )
  if (counts.differentValues || counts.onlyBefore || counts.onlyAfter) process.exitCode = 1
} else if (main) await snapshot()
