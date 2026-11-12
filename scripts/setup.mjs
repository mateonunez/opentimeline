import { spawnSync } from 'node:child_process'
import { access, copyFile } from 'node:fs/promises'

try {
  await access('.env')
} catch {
  await copyFile('.env.example', '.env')
}
function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
run('docker', ['compose', 'up', '-d', '--wait', 'db'])
run('pnpm', ['db:migrate'])
run('pnpm', ['bootstrap'])
console.log(
  `Ready. Run pnpm dev, then open ${process.env.WEB_ORIGIN ?? 'http://127.0.0.1:4430'}. Paste the owner token on the sign-in page.`,
)
