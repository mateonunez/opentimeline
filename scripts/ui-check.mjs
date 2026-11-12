// pnpm ui:check [web origin] [--shots <dir>]
// Drives the installed Google Chrome headless over the DevTools protocol through the pages a release touches most and
// fails on a missing landmark, an uncaught page error or a page wider than a phone. It signs in with the owner token
// file (never printed) and reads like the owner, so point it at a copy of the database (CONTRIBUTING.md).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { positionals, values } = parseArgs({ allowPositionals: true, options: { shots: { type: 'string' } } })
const web = new URL(positionals[0] ?? process.env.WEB_ORIGIN ?? 'http://127.0.0.1:4430')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(web.hostname), 'UI checks only target loopback.')
const token = (
  await readFile(
    process.env.TIMELINE_TOKEN_FILE ?? `.local/${process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'}-owner.token`,
    'utf8',
  )
).trim()
const chromePath =
  process.env.CHROME_PATH ??
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome')
const profile = await mkdtemp(join(tmpdir(), 'ui-check-'))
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
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let target
for (let i = 0; i < 50 && !target; i++) {
  await wait(200)
  target = await fetch(`http://127.0.0.1:${port}/json`)
    .then((r) => r.json())
    .then((list) => list.find((t) => t.type === 'page'))
    .catch(() => undefined)
}
assert.ok(target, `Chrome did not start (${chromePath}); set CHROME_PATH.`)
const socket = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve) => socket.addEventListener('open', resolve))
let id = 0
const pending = new Map(),
  errors = []
socket.addEventListener('message', (message) => {
  const data = JSON.parse(message.data)
  if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.text)
  pending.get(data.id)?.(data)
  pending.delete(data.id)
})
const send = (method, params = {}) =>
  new Promise((resolve) => {
    pending.set(++id, resolve)
    socket.send(JSON.stringify({ id, method, params }))
  })
const evaluate = async (expression) =>
  (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value
async function open(path, width = 1440, height = 1000) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
  await send('Page.navigate', { url: new URL(path, web).href })
  for (let i = 0; i < 40; i++) {
    await wait(250)
    if ((await evaluate('document.readyState')) === 'complete') break
  }
  await wait(1500)
}
async function shot(name) {
  if (!values.shots) return
  const image = await send('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(values.shots, `${name}.png`), Buffer.from(image.result.data, 'base64'))
}
const checks = []
async function check(name, path, expression, width) {
  errors.length = 0
  await open(path, width)
  const result = await evaluate(expression)
  await shot(name)
  checks.push({
    name,
    ok: result === true && errors.length === 0,
    detail: errors[0] ?? (result === true ? '' : String(result)),
  })
}
const fitsPhone = '(document.scrollingElement.scrollWidth <= innerWidth + 1 || "wider than the screen")'

try {
  if (values.shots) await mkdir(values.shots, { recursive: true })
  await send('Network.enable')
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Network.setCookie', {
    name: 'timeline_access',
    value: token,
    domain: web.hostname,
    path: '/',
    httpOnly: true,
  })
  await check(
    'for-you',
    '/',
    '!!document.querySelector(".live-app article.live-post") || "no story in For you: run this against a populated copy of the database"',
  )
  const story = await evaluate(
    '(document.querySelector(".live-app article.live-post a[href^=\\"/events/\\"]")||{}).getAttribute?.("href")',
  )
  assert.ok(story, 'For you links to no story: run this against a populated copy of the database.')
  await check(
    'story',
    story,
    '!!document.querySelector(".story-app .sidebar") && !!document.querySelector("main.standalone-event h1") || "story shell or title missing"',
  )
  await check(
    'share',
    `/share?${new URLSearchParams({ title: 'UI check', url: 'https://example.com/ui-check' })}`,
    'location.hash === "#compose-home" && [...document.querySelectorAll(".compose-attachment, [class*=compose] strong")].some((e) => e.textContent.includes("UI check")) || "share draft missing"',
  )
  // The share draft lives in this tab's session storage only; clear it so nothing lingers.
  await evaluate('sessionStorage.clear(), true')
  await check('search', '/search?q=release', '!!document.querySelector(".live-app article") || "no search results"')
  await check(
    'settings-access',
    '/settings/access',
    '[...document.querySelectorAll(".ui-panel h2")].some((e) => e.textContent === "Agents") || "fleet board missing"',
  )
  await check('for-you-phone', '/', fitsPhone, 390)
  await check('story-phone', story, fitsPhone, 390)
} finally {
  socket.close()
  const exited =
    chrome.exitCode === null && chrome.signalCode === null
      ? once(chrome, 'exit', { signal: AbortSignal.timeout(5000) }).catch(() => {})
      : undefined
  chrome.kill()
  // Chrome writes its profile until it exits; removing the directory earlier leaves it behind in the temp directory.
  await exited
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ` — ${c.detail}` : ''}`)
if (checks.some((c) => !c.ok)) process.exitCode = 1
