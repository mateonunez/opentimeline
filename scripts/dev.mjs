import { spawn } from 'node:child_process'

// The web port follows WEB_ORIGIN, so a second checkout with its own .env does not collide with the first.
const web = new URL(process.env.WEB_ORIGIN ?? 'http://127.0.0.1:4430')
const webPort = web.port || (web.protocol === 'https:' ? '443' : '80')
const children = [
  spawn(process.execPath, ['--conditions=development', '--watch', 'apps/api/src/index.ts'], {
    stdio: 'inherit',
    env: process.env,
  }),
  spawn(
    'pnpm',
    ['--filter', '@opentimeline/web', 'exec', 'next', 'dev', '--hostname', '127.0.0.1', '--port', webPort],
    {
      stdio: 'inherit',
      env: process.env,
    },
  ),
]
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children) child.kill('SIGTERM')
  setTimeout(() => process.exit(code), 500).unref()
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop())
for (const child of children) {
  child.on('error', (error) => {
    console.error(error.message)
    stop(1)
  })
  child.on('exit', (code) => stop(code ?? 0))
}
