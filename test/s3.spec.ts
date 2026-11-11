import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { test } from 'node:test'
import { blobKey, blobStoreFromEnv, s3Store, videoKey } from '../packages/events/src/blob-store.ts'

// Runs against a real S3-compatible endpoint only when one is given, such as the `minio` Compose profile:
// TEST_S3_ENDPOINT=http://127.0.0.1:9000 TEST_S3_ACCESS_KEY_ID=… TEST_S3_SECRET_ACCESS_KEY=… pnpm test
const env = process.env,
  endpoint = env.TEST_S3_ENDPOINT
const settings = {
  endpoint: endpoint ?? '',
  bucket: env.TEST_S3_BUCKET ?? 'timeline',
  videoBucket: env.TEST_S3_VIDEO_BUCKET ?? 'timeline-videos',
  region: env.TEST_S3_REGION ?? 'us-east-1',
  accessKeyId: env.TEST_S3_ACCESS_KEY_ID ?? '',
  secretAccessKey: env.TEST_S3_SECRET_ACCESS_KEY ?? '',
}

test('a real bucket stores, sizes, streams and removes assets, with videos in their own bucket (ADR 0072)', {
  skip: !endpoint && 'set TEST_S3_ENDPOINT to run against a bucket',
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'timeline-s3-'))
  try {
    const store = blobStoreFromEnv(dir, {
        TIMELINE_ASSET_STORE: 's3',
        TIMELINE_S3_ENDPOINT: settings.endpoint,
        TIMELINE_S3_BUCKET: settings.bucket,
        TIMELINE_S3_REGION: settings.region,
        TIMELINE_S3_ACCESS_KEY_ID: settings.accessKeyId,
        TIMELINE_S3_SECRET_ACCESS_KEY: settings.secretAccessKey,
        TIMELINE_VIDEO_STORE: 's3',
        TIMELINE_VIDEO_S3_BUCKET: settings.videoBucket,
      }),
      assets = s3Store(settings),
      videos = s3Store({ ...settings, bucket: settings.videoBucket })
    const org = `test-${randomUUID()}`,
      image = blobKey(org, randomUUID()),
      video = videoKey(org, randomUUID()),
      staged = join(dir, 'staged.part')

    assert.equal(await store.get(image), null)
    await store.put(image, Buffer.from('image bytes'), 'image/webp')
    assert.equal((await store.get(image))?.toString(), 'image bytes')
    assert.equal(await store.size(image), 11)
    assert.equal(await videos.size(image), null, 'images stay out of the video bucket')

    await writeFile(staged, '0123456789')
    await store.putFile(video, staged, 'video/mp4')
    await assert.rejects(stat(staged), 'the staged file is gone once stored')
    assert.equal(await store.size(video), 10)
    assert.equal(await text(await store.stream(video, 2, 5)), '2345')
    assert.equal(await videos.size(video), 10)
    assert.equal(await assets.size(video), null, 'videos stay out of the asset bucket')

    await store.remove([image, video])
    assert.equal(await store.get(image), null)
    assert.equal(await store.size(video), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
