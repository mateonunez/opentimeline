import { access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Embedder } from '@opentimeline/events/service'

/** The local embedding model (ADR 0055): multilingual, MIT-licensed base, quantized; pinned to one revision. */
export const embeddingModel = {
  id: 'Xenova/multilingual-e5-small',
  revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
  weights: 'onnx/model_quantized.onnx',
} as const
const defaultDir = fileURLToPath(new URL('../../../.local/models/', import.meta.url))

/**
 * The local embedder when its files are present (`pnpm embeddings:fetch`) and TIMELINE_EMBEDDINGS is not `off`;
 * otherwise null, and search stays lexical. It never downloads: remote models are disabled.
 */
export async function localEmbedder(dir = process.env.TIMELINE_MODELS_DIR ?? defaultDir): Promise<Embedder | null> {
  if (process.env.TIMELINE_EMBEDDINGS === 'off') return null
  const weights = `${dir.replace(/\/?$/, '/')}${embeddingModel.id}/${embeddingModel.weights}`
  if (
    !(await access(weights).then(
      () => true,
      () => false,
    ))
  )
    return null
  const { env, pipeline } = await import('@huggingface/transformers')
  env.allowRemoteModels = false
  env.localModelPath = dir
  const extract = await pipeline('feature-extraction', embeddingModel.id, { dtype: 'q8' })
  return {
    model: embeddingModel.id,
    async embed(texts, kind) {
      // E5 models expect these prefixes; vectors come back normalized, so a dot product is the cosine.
      const output = await extract(
        texts.map((text) => `${kind}: ${text}`),
        { pooling: 'mean', normalize: true },
      )
      return output.tolist() as number[][]
    },
  }
}
