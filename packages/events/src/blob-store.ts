import { createHash, createHmac } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { TimelineError } from './result.ts'

/**
 * Where asset bytes live (ADR 0066, videos since ADR 0068). PostgreSQL keeps each asset's metadata, checksum and
 * size; the bytes go to a local directory by default, or to an S3-compatible bucket (AWS S3, Google Cloud Storage
 * through its S3 interoperability, Cloudflare R2, MinIO). Another provider is one more implementation of this interface.
 */
export interface BlobStore {
  readonly kind: 'files' | 's3'
  put(key: string, bytes: Buffer, mediaType: string): Promise<void>
  /** Moves a finished local file (a staged video upload) into the store; the local file is gone afterwards. */
  putFile(key: string, path: string, mediaType: string): Promise<void>
  /** The bytes, or null when the store has no object under this key. */
  get(key: string): Promise<Buffer | null>
  /** The stored size in bytes, or null when the store has no object under this key. */
  size(key: string): Promise<number | null>
  /** Bytes `start` to `end` inclusive, streamed: a video is served in ranges, never loaded whole. */
  stream(key: string, start: number, end: number): Promise<Readable>
  remove(keys: string[]): Promise<void>
}

/** One asset's key: its organization and id, lower-case, so a key never comes from user input. */
export const blobKey = (organizationId: string, id: string) =>
  `${organizationId.toLowerCase()}/assets/${id.toLowerCase()}`
/** A video's key; with the file store it is the same path videos had before ADR 0068, so nothing moves on upgrade. */
export const videoKey = (organizationId: string, id: string) =>
  `${organizationId.toLowerCase()}/${id.toLowerCase()}.mp4`
/** Whether a key is a video's (`videoKey`); `blobKey` never ends in `.mp4`. */
export const isVideoKey = (key: string) => key.endsWith('.mp4')
/** The key of any asset row. */
export const assetKey = (row: { organization_id: string; id: string; media_type: string }) =>
  row.media_type === 'video/mp4' ? videoKey(row.organization_id, row.id) : blobKey(row.organization_id, row.id)

/**
 * An asset's bytes: still in PostgreSQL for assets stored before ADR 0066, otherwise from the store. A missing or
 * truncated object is a temporary server problem, never another asset's bytes.
 */
export async function readAsset(
  store: BlobStore,
  row: { organization_id: string; id: string; bytes: Buffer | null; byte_size: string | number | null },
) {
  if (row.bytes) return row.bytes
  const bytes = await store.get(blobKey(row.organization_id, row.id))
  if (!bytes || bytes.length !== Number(row.byte_size))
    throw new TimelineError('MEDIA_UNAVAILABLE', 'This file is temporarily unavailable on the server.', 503)
  return bytes
}

const missing = (error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return null
  throw error
}
export function fileStore(directory: string): BlobStore {
  const path = (key: string) => join(directory, ...key.split('/'))
  return {
    kind: 'files',
    async put(key, bytes) {
      const target = path(key),
        staging = `${target}.part`
      await mkdir(dirname(target), { recursive: true })
      await writeFile(staging, bytes)
      await rename(staging, target)
    },
    async putFile(key, source) {
      const target = path(key)
      await mkdir(dirname(target), { recursive: true })
      await rename(source, target)
    },
    get: (key) => readFile(path(key)).catch(missing),
    size: (key) => stat(path(key)).then((file) => file.size, missing),
    stream: async (key, start, end) => createReadStream(path(key), { start, end }),
    async remove(keys) {
      // shortcut: a failed unlink leaves an unreferenced file behind, like videos; sweep if it ever matters.
      await Promise.all(keys.map((key) => rm(path(key), { force: true }).catch(() => {})))
    },
  }
}

export interface S3Config {
  /** Path-style endpoint, such as https://s3.eu-west-1.amazonaws.com or https://storage.googleapis.com. */
  endpoint: string
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
}

const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
const hmac = (key: Buffer | string, value: string) => createHmac('sha256', key).update(value).digest()
const encodePath = (path: string) =>
  path
    .split('/')
    .map((part) =>
      encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`),
    )
    .join('/')

/** AWS Signature Version 4 headers for one request without a query string. */
export function signS3(
  config: Pick<S3Config, 'region' | 'accessKeyId' | 'secretAccessKey'>,
  request: { method: string; host: string; path: string; headers?: Record<string, string>; payloadHash: string },
  now = new Date(),
) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, ''),
    day = stamp.slice(0, 8),
    scope = `${day}/${config.region}/s3/aws4_request`
  const headers: Record<string, string> = {
    ...request.headers,
    host: request.host,
    'x-amz-content-sha256': request.payloadHash,
    'x-amz-date': stamp,
  }
  const names = Object.keys(headers)
    .map((name) => name.toLowerCase())
    .sort()
  const lower = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value.trim()]))
  const signed = names.join(';')
  const canonical = [
    request.method,
    encodePath(request.path),
    '',
    ...names.map((name) => `${name}:${lower[name]}`),
    '',
    signed,
    request.payloadHash,
  ].join('\n')
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n')
  const key = hmac(hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, day), config.region), 's3'), 'aws4_request')
  const signature = createHmac('sha256', key).update(toSign).digest('hex')
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
  }
}

export function s3Store(config: S3Config, request: typeof fetch = fetch): BlobStore {
  const base = new URL(config.endpoint)
  if (base.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))
    throw new Error('Use an HTTPS bucket endpoint, or HTTP on loopback.')
  async function call(method: string, key: string, body?: Buffer, mediaType?: string, range?: string) {
    const path = `${base.pathname.replace(/\/$/, '')}/${config.bucket}/${key}`
    const headers = signS3(config, {
      method,
      host: base.host,
      path,
      headers: mediaType ? { 'content-type': mediaType } : {},
      payloadHash: sha256(body ?? ''),
    })
    delete (headers as Record<string, string>).host
    return request(new URL(encodePath(path), base.origin), {
      method,
      // Range is not part of the signature: SigV4 lets unsigned headers ride along.
      headers: range ? { ...headers, range } : headers,
      body: body ? new Uint8Array(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
  }
  async function put(key: string, bytes: Buffer, mediaType: string) {
    const response = await call('PUT', key, bytes, mediaType)
    if (!response.ok) throw new Error(`The bucket refused the upload (HTTP ${response.status}).`)
  }
  return {
    kind: 's3',
    put,
    async putFile(key, path, mediaType) {
      // shortcut: reads the whole file (videos are at most 50 MB); stream with UNSIGNED-PAYLOAD if limits grow.
      await put(key, await readFile(path), mediaType)
      await rm(path, { force: true })
    },
    async get(key) {
      const response = await call('GET', key)
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`The bucket refused the read (HTTP ${response.status}).`)
      return Buffer.from(await response.arrayBuffer())
    },
    async size(key) {
      const response = await call('HEAD', key)
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`The bucket refused the read (HTTP ${response.status}).`)
      return Number(response.headers.get('content-length'))
    },
    async stream(key, start, end) {
      const response = await call('GET', key, undefined, undefined, `bytes=${start}-${end}`)
      if (!response.ok || !response.body) throw new Error(`The bucket refused the read (HTTP ${response.status}).`)
      return Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)
    },
    async remove(keys) {
      await Promise.all(keys.map((key) => call('DELETE', key).catch(() => null)))
    },
  }
}

/** The store for each asset class (ADR 0072): videos may live apart from images and artifacts, in their own bucket. */
export interface AssetStores {
  assets: BlobStore
  videos: BlobStore
}

/** One `BlobStore` that sends each key to its class's store, so callers and keys stay as they are. */
export function routedStore(stores: AssetStores): BlobStore & AssetStores {
  const to = (key: string) => (isVideoKey(key) ? stores.videos : stores.assets)
  return {
    ...stores,
    kind: stores.assets.kind,
    put: (key, bytes, mediaType) => to(key).put(key, bytes, mediaType),
    putFile: (key, path, mediaType) => to(key).putFile(key, path, mediaType),
    get: (key) => to(key).get(key),
    size: (key) => to(key).size(key),
    stream: (key, start, end) => to(key).stream(key, start, end),
    async remove(keys) {
      await Promise.all([
        stores.assets.remove(keys.filter((key) => !isVideoKey(key))),
        stores.videos.remove(keys.filter(isVideoKey)),
      ])
    },
  }
}

function storeFromEnv(variable: string, prefix: string, mediaDir: string, env: NodeJS.ProcessEnv): BlobStore {
  const kind = env[variable] ?? 'files'
  if (kind === 'files') return fileStore(mediaDir)
  if (kind !== 's3') throw new Error(`${variable} must be files or s3.`)
  // A video bucket inherits each setting it does not override, so a second bucket at the same provider is one line.
  const read = (name: string) => env[`${prefix}${name}`] || env[`TIMELINE_S3_${name}`] || ''
  const config = {
    endpoint: read('ENDPOINT'),
    bucket: read('BUCKET'),
    region: read('REGION') || 'us-east-1',
    accessKeyId: read('ACCESS_KEY_ID'),
    secretAccessKey: read('SECRET_ACCESS_KEY'),
  }
  if (!config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey)
    throw new Error(
      `Set ${prefix}ENDPOINT, ${prefix}BUCKET, ${prefix}ACCESS_KEY_ID and ${prefix}SECRET_ACCESS_KEY${prefix === 'TIMELINE_S3_' ? '' : ' (each falls back to its TIMELINE_S3_ value)'}.`,
    )
  return s3Store(config)
}

/**
 * `TIMELINE_ASSET_STORE=files` (default, the media directory) or `s3` with the `TIMELINE_S3_*` settings. Set
 * `TIMELINE_VIDEO_STORE` to keep videos in another store, such as their own bucket with `TIMELINE_VIDEO_S3_*`.
 */
export function blobStoreFromEnv(mediaDir: string, env: NodeJS.ProcessEnv = process.env): BlobStore {
  const assets = storeFromEnv('TIMELINE_ASSET_STORE', 'TIMELINE_S3_', mediaDir, env)
  if (!env.TIMELINE_VIDEO_STORE) return assets
  return routedStore({ assets, videos: storeFromEnv('TIMELINE_VIDEO_STORE', 'TIMELINE_VIDEO_S3_', mediaDir, env) })
}
