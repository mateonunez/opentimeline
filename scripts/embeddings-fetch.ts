// Fetch the local embedding model once (ADR 0055): exactly these files, into .local/models. The API never downloads.
import { createWriteStream } from 'node:fs'
import { mkdir, rename, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { embeddingModel } from '../apps/api/src/embedder.ts'

const files = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'special_tokens_map.json',
  embeddingModel.weights,
]
const root = join(process.env.TIMELINE_MODELS_DIR ?? '.local/models', embeddingModel.id)
for (const file of files) {
  const target = join(root, file)
  if (
    await stat(target).then(
      (s) => s.size > 0,
      () => false,
    )
  ) {
    console.log(`kept ${file}`)
    continue
  }
  const response = await fetch(`https://huggingface.co/${embeddingModel.id}/resolve/${embeddingModel.revision}/${file}`)
  if (!response.ok || !response.body) throw new Error(`${file}: HTTP ${response.status}`)
  await mkdir(dirname(target), { recursive: true })
  // Write beside the target and rename, so an interrupted download never looks complete.
  await pipeline(
    Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
    createWriteStream(`${target}.part`),
  )
  await rename(`${target}.part`, target)
  console.log(`fetched ${file} (${((await stat(target)).size / 1e6).toFixed(1)} MB)`)
}
console.log(`Embedding model ready in ${root}. Restart the API to use it.`)
