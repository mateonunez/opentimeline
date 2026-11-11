import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { test } from 'node:test'
import {
  assetKey,
  blobKey,
  blobStoreFromEnv,
  fileStore,
  routedStore,
  s3Store,
  signS3,
  videoKey,
} from '../packages/events/src/blob-store.ts'

test('S3 requests are signed with AWS Signature Version 4 (the published GET Object example)', () => {
  const headers = signS3(
    {
      region: 'us-east-1',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    },
    {
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      headers: { Range: 'bytes=0-9' },
      payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    },
    new Date('2013-05-24T00:00:00Z'),
  )
  assert.equal(
    headers.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  )
})

test('the file store writes, reads and removes by key; a missing object reads as null', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'blobs-'))
  try {
    const store = fileStore(dir),
      key = blobKey('ORG', 'ID')
    assert.equal(key, 'org/assets/id')
    assert.equal(await store.get(key), null)
    await store.put(key, Buffer.from('bytes'), 'image/webp')
    assert.equal((await store.get(key))?.toString(), 'bytes')
    await store.remove([key])
    assert.equal(await store.get(key), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the S3 store uses path-style addresses on the configured endpoint and treats 404 as missing', async () => {
  const calls: { url: string; method: string }[] = []
  const store = s3Store(
    {
      endpoint: 'http://127.0.0.1:9000',
      bucket: 'timeline',
      region: 'eu-west-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
    },
    (async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), method: String(init.method) })
      return new Response(init.method === 'GET' ? null : '', { status: init.method === 'GET' ? 404 : 200 })
    }) as typeof fetch,
  )
  await store.put('org/assets/id', Buffer.from('x'), 'image/webp')
  assert.equal(await store.get('org/assets/id'), null)
  assert.deepEqual(calls, [
    { url: 'http://127.0.0.1:9000/timeline/org/assets/id', method: 'PUT' },
    { url: 'http://127.0.0.1:9000/timeline/org/assets/id', method: 'GET' },
  ])
  assert.throws(() =>
    s3Store({
      endpoint: 'http://bucket.example.com',
      bucket: 'b',
      region: 'r',
      accessKeyId: 'k',
      secretAccessKey: 's',
    }),
  )
  assert.throws(() => blobStoreFromEnv('/tmp', { TIMELINE_ASSET_STORE: 's3' }), /TIMELINE_S3_ENDPOINT/)
  assert.equal(blobStoreFromEnv('/tmp', {}).kind, 'files')
})

test('videos move into the store at the path they always had and stream by range (ADR 0068)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeline-blobs-'))
  try {
    const store = fileStore(dir),
      key = videoKey('ORG', 'ID'),
      staged = join(dir, 'staged.part')
    assert.equal(key, 'org/id.mp4')
    assert.equal(assetKey({ organization_id: 'org', id: 'id', media_type: 'video/mp4' }), key)
    assert.equal(assetKey({ organization_id: 'org', id: 'id', media_type: 'image/webp' }), blobKey('org', 'id'))
    await writeFile(staged, '0123456789')
    await store.putFile(key, staged, 'video/mp4')
    await assert.rejects(stat(staged))
    assert.equal(await readFile(join(dir, 'org', 'id.mp4'), 'utf8'), '0123456789')
    assert.equal(await store.size(key), 10)
    assert.equal(await text(await store.stream(key, 2, 5)), '2345')
    assert.equal(await store.size('org/missing.mp4'), null)
    await store.remove([key])
    assert.equal(await store.size(key), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the S3 store reads a video size with HEAD and its ranges with an unsigned Range header', async () => {
  const calls: { method: string; range: string | null; signed: string }[] = []
  const store = s3Store(
    {
      endpoint: 'http://127.0.0.1:9000',
      bucket: 'timeline',
      region: 'eu-west-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
    },
    (async (_url: URL, init: RequestInit) => {
      const headers = new Headers(init.headers)
      calls.push({
        method: String(init.method),
        range: headers.get('range'),
        signed: headers.get('authorization') ?? '',
      })
      if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': '10' } })
      return new Response('2345', { status: 206 })
    }) as typeof fetch,
  )
  assert.equal(await store.size('org/id.mp4'), 10)
  assert.equal(await text(await store.stream('org/id.mp4', 2, 5)), '2345')
  assert.equal(calls[1].range, 'bytes=2-5')
  assert.doesNotMatch(calls[1].signed, /range/)
})

test('a routed store sends video keys to the video store and every other key to the asset store (ADR 0072)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeline-routes-'))
  try {
    const assets = fileStore(join(dir, 'assets')),
      videos = fileStore(join(dir, 'videos')),
      store = routedStore({ assets, videos }),
      image = blobKey('org', 'image'),
      video = videoKey('org', 'video')
    await store.put(image, Buffer.from('image'), 'image/webp')
    await store.put(video, Buffer.from('0123456789'), 'video/mp4')
    assert.equal((await assets.get(image))?.toString(), 'image')
    assert.equal(await videos.get(image), null)
    assert.equal(await assets.size(video), null)
    assert.equal(await store.size(video), 10)
    assert.equal(await text(await store.stream(video, 2, 5)), '2345')
    await store.remove([image, video])
    assert.equal(await assets.get(image), null)
    assert.equal(await videos.size(video), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('TIMELINE_VIDEO_STORE adds a video store; its bucket settings fall back to TIMELINE_S3_*', async () => {
  const s3 = {
    TIMELINE_ASSET_STORE: 's3',
    TIMELINE_S3_ENDPOINT: 'http://127.0.0.1:9000',
    TIMELINE_S3_BUCKET: 'timeline',
    TIMELINE_S3_ACCESS_KEY_ID: 'k',
    TIMELINE_S3_SECRET_ACCESS_KEY: 's',
  }
  assert.equal('videos' in blobStoreFromEnv('/tmp', s3), false, 'unset: one store, as before')
  const urls: string[] = [],
    original = globalThis.fetch
  // The S3 store takes the global fetch when it is built.
  globalThis.fetch = (async (url: URL) => {
    urls.push(String(url))
    return new Response(null, { status: 404 })
  }) as typeof fetch
  try {
    const store = blobStoreFromEnv('/tmp', { ...s3, TIMELINE_VIDEO_STORE: 's3', TIMELINE_VIDEO_S3_BUCKET: 'videos' })
    assert.equal(store.kind, 's3')
    await store.get(blobKey('org', 'id'))
    await store.get(videoKey('org', 'id'))
  } finally {
    globalThis.fetch = original
  }
  assert.deepEqual(urls, ['http://127.0.0.1:9000/timeline/org/assets/id', 'http://127.0.0.1:9000/videos/org/id.mp4'])
  assert.equal(blobStoreFromEnv('/tmp', { TIMELINE_VIDEO_STORE: 'files' }).kind, 'files')
  assert.throws(
    () => blobStoreFromEnv('/tmp', { TIMELINE_VIDEO_STORE: 's3', TIMELINE_VIDEO_S3_BUCKET: 'videos' }),
    /TIMELINE_VIDEO_S3_ENDPOINT.*falls back/,
  )
  assert.throws(() => blobStoreFromEnv('/tmp', { TIMELINE_VIDEO_STORE: 'gcs' }), /TIMELINE_VIDEO_STORE must be/)
})
