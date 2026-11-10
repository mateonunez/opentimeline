import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { publishingPolicy } from '@opentimeline/events'

// Keep Node file reads separate from bundler asset URLs.
const directory = dirname(fileURLToPath(import.meta.url))
export const contributionPolicy = {
  ...publishingPolicy,
  conduct: readFileSync(join(directory, '../policies/code-of-conduct.md'), 'utf8'),
  publishing: readFileSync(join(directory, '../policies/publishing.md'), 'utf8'),
}
