import { spawn } from 'node:child_process'

const children = [
  spawn(process.execPath, ['--conditions=development', '--watch', 'apps/api/src/index.ts'], {
    stdio: 'inherit',
    env: process.env,
  }),
  spawn('pnpm', ['--filter', '@opentimeline/web', 'dev'], { stdio: 'inherit', env: process.env }),
]
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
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
