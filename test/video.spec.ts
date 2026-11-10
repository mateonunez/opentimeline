import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { after, before, test } from 'node:test'
import type { Role } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import { inspectMp4 } from '@opentimeline/events/video'
import pg from 'pg'
import { buildApp, byteRange } from '../apps/api/src/app.ts'
import { mp4, multipart } from './mp4-fixture.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
if (!url) throw new Error('Tests require TEST_DATABASE_URL or DATABASE_URL (local PostgreSQL).')
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
  throw new Error('Tests only run against loopback PostgreSQL.')
const media = await mkdtemp(join(tmpdir(), 'timeline-video-'))
process.env.TIMELINE_MEDIA_DIR = media
const schema = `test_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url })
const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
const app = await buildApp(pool)
async function identity(role: Role = 'owner', organizationId?: string) {
  const org = organizationId ?? randomUUID(),
    id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  if (!organizationId) await pool.query('INSERT INTO organizations VALUES($1,$2,$3)', [org, org, 'Test organization'])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, 'Test actor', 'human'])
  await pool.query('INSERT INTO memberships VALUES($1,$2,$3)', [org, id, role])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  return { org, id, token, headers: { authorization: `Bearer ${token}` } }
}
async function upload(headers: Record<string, string>, bytes: Buffer, type = 'video/mp4') {
  const body = multipart(bytes, 'clip.mp4', type)
  return app.inject({
    method: 'POST',
    url: '/v1/assets/video',
    headers: { ...headers, 'content-type': body.contentType },
    payload: body.payload,
  })
}
const publish = (headers: Record<string, string>, payload: object) =>
  app.inject({ method: 'POST', url: '/v1/events', headers, payload })
const staged = async () => readdir(join(media, '.staging')).catch(() => [])
before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
  await app.ready()
})
after(async () => {
  await app.close()
  await pool.end()
  await admin.query(`DROP SCHEMA ${schema} CASCADE`)
  await admin.end()
  await rm(media, { recursive: true, force: true })
})

test('the MP4 inspector accepts H.264 with optional AAC and refuses other or disguised bytes', async () => {
  const inspect = (bytes: Buffer) =>
    inspectMp4(async (position, length) => bytes.subarray(position, position + length), bytes.length)
  assert.deepEqual(await inspect(mp4()), { info: { durationMs: 2000, width: 320, height: 180, hasAudio: false } })
  assert.equal(((await inspect(mp4({ audio: true }))) as { info: { hasAudio: boolean } }).info.hasAudio, true)
  for (const bytes of [
    mp4({ codec: 'hvc1' }),
    mp4({ extraTrack: 'text' }),
    Buffer.from('<svg onload="alert(1)"/>'),
    mp4().subarray(0, 200),
  ])
    assert.match(((await inspect(bytes as Buffer)) as { issue?: string }).issue ?? '', /H\.264/)
  assert.match(((await inspect(mp4({ fragmented: true }))) as { issue: string }).issue, /Fragmented/)
  assert.match(((await inspect(mp4({ seconds: 601 }))) as { issue: string }).issue, /10 minutes/)
  assert.match(((await inspect(mp4({ width: 4096, height: 2160 }))) as { issue: string }).issue, /3840/)
})

test('byte ranges follow one-range semantics and ignore malformed headers', () => {
  assert.deepEqual(byteRange('bytes=0-99', 1000), [0, 99])
  assert.deepEqual(byteRange('bytes=900-', 1000), [900, 999])
  assert.deepEqual(byteRange('bytes=-10', 1000), [990, 999])
  assert.deepEqual(byteRange('bytes=-5000', 1000), [0, 999])
  assert.deepEqual(byteRange('bytes=10-99999', 1000), [10, 999])
  assert.equal(byteRange('bytes=1000-', 1000), 'unsatisfiable')
  assert.equal(byteRange('bytes=-0', 1000), 'unsatisfiable')
  for (const header of [undefined, 'bytes=abc', 'bytes=5-1', 'bytes=0-1,5-6', 'items=0-1', 'bytes=-'])
    assert.equal(byteRange(header, 1000), null)
})

test('videos upload as verified MP4, stay private until published and stream ranges', async () => {
  const a = await identity(),
    peer = await identity('member', a.org),
    outsider = await identity(),
    reader = await identity('reader', a.org)
  const bytes = mp4({ audio: true, mediaBytes: 200_000 })
  const uploaded = await upload(a.headers, bytes)
  assert.equal(uploaded.statusCode, 201, uploaded.body)
  const asset = uploaded.json()
  assert.deepEqual(
    { mediaType: asset.mediaType, bytes: asset.bytes, durationMs: asset.durationMs, hasAudio: asset.hasAudio },
    { mediaType: 'video/mp4', bytes: bytes.length, durationMs: 2000, hasAudio: true },
  )
  assert.equal((await stat(join(media, a.org, `${asset.id}.mp4`))).size, bytes.length)
  assert.deepEqual(await staged(), [])
  assert.equal((await upload(reader.headers, bytes)).statusCode, 403)
  const disguised = await upload(a.headers, Buffer.from('\xff\xd8\xff\xe0 not a video', 'latin1'))
  assert.equal(disguised.json().error.code, 'INVALID_VIDEO')
  assert.equal((await upload(a.headers, mp4({ codec: 'hvc1' }))).statusCode, 400)
  assert.deepEqual(await staged(), [])

  for (const viewer of [peer, outsider])
    assert.equal((await app.inject({ url: `/v1/assets/${asset.id}`, headers: viewer.headers })).statusCode, 404)
  const whole = await app.inject({ url: `/v1/assets/${asset.id}`, headers: a.headers })
  assert.equal(whole.statusCode, 200)
  assert.equal(whole.headers['content-type'], 'video/mp4')
  assert.equal(whole.headers['accept-ranges'], 'bytes')
  assert.deepEqual(whole.rawPayload, bytes)

  const post = {
    id: randomUUID(),
    kind: 'post',
    content: [
      {
        type: 'video',
        assetId: asset.id,
        description: 'A synthetic two-second clip with a tone.',
        transcript: 'SYNTHETIC_TRANSCRIPT_PHRASE spoken over the tone.',
        chapters: [
          { at: 0, title: 'Opening' },
          { at: 1, title: 'Tone' },
        ],
      },
    ],
  }
  assert.equal((await publish(peer.headers, { ...post, id: randomUUID() })).json().error.code, 'INVALID_ASSET')
  const created = await publish(a.headers, post)
  assert.equal(created.statusCode, 201, created.body)
  assert.equal((await publish(a.headers, post)).statusCode, 200, 'an exact retry returns the original receipt')

  const ranged = await app.inject({
    url: `/v1/assets/${asset.id}`,
    headers: { ...peer.headers, range: 'bytes=100-199' },
  })
  assert.equal(ranged.statusCode, 206)
  assert.equal(ranged.headers['content-range'], `bytes 100-199/${bytes.length}`)
  assert.equal(ranged.headers['content-length'], '100')
  assert.deepEqual(ranged.rawPayload, bytes.subarray(100, 200))
  const tail = await app.inject({ url: `/v1/assets/${asset.id}`, headers: { ...peer.headers, range: 'bytes=-16' } })
  assert.deepEqual(tail.rawPayload, bytes.subarray(bytes.length - 16))
  const beyond = await app.inject({
    url: `/v1/assets/${asset.id}`,
    headers: { ...peer.headers, range: `bytes=${bytes.length}-` },
  })
  assert.equal(beyond.statusCode, 416)
  assert.equal(beyond.headers['content-range'], `bytes */${bytes.length}`)
  const malformed = await app.inject({
    url: `/v1/assets/${asset.id}`,
    headers: { ...peer.headers, range: 'bytes=9-1' },
  })
  assert.equal(malformed.statusCode, 200)
  assert.equal(malformed.rawPayload.length, bytes.length)
  const head = await app.inject({ method: 'HEAD', url: `/v1/assets/${asset.id}`, headers: peer.headers })
  assert.equal(head.statusCode, 200)
  assert.equal(head.headers['content-length'], String(bytes.length))
  assert.equal(head.rawPayload.length, 0)
  assert.equal((await app.inject({ url: `/v1/assets/${asset.id}`, headers: outsider.headers })).statusCode, 404)

  const found = await app.inject({ url: '/v1/search?q=SYNTHETIC_TRANSCRIPT_PHRASE', headers: peer.headers })
  assert.deepEqual(
    found.json().items.map((e: { id: string }) => e.id),
    [post.id],
  )
  const exported = await app.inject({ url: `/v1/events/${post.id}/export`, headers: peer.headers })
  assert.equal(exported.statusCode, 200, exported.body)
  assert.match(exported.json().markdown, /\*\*Video\*\*/)
  assert.match(exported.json().markdown, /- 0:01 Tone/)
  assert.match(exported.json().markdown, /not embedded or interpreted/)

  await app.inject({ method: 'DELETE', url: `/v1/events/${post.id}`, headers: a.headers })
  assert.equal((await app.inject({ url: `/v1/assets/${asset.id}`, headers: a.headers })).statusCode, 404)
  await assert.rejects(stat(join(media, a.org, `${asset.id}.mp4`)))
})

test('video references are typed, owned, counted and checked against the verified duration', async () => {
  const a = await identity(),
    b = await identity('member', a.org)
  const video = (await upload(a.headers, mp4())).json().id,
    second = (await upload(a.headers, mp4())).json().id,
    foreign = (await upload(b.headers, mp4())).json().id
  const image = (
    await app.inject({
      method: 'POST',
      url: '/v1/assets/base64',
      headers: a.headers,
      payload: {
        filename: 'poster.png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWM4YKtywFaFAUIBACIaBIW6cm71AAAAAElFTkSuQmCC',
      },
    })
  ).json().id
  const block = (extra: object = {}) => ({ type: 'video', assetId: video, description: 'A clip.', ...extra })
  const code = async (content: object[]) =>
    (await publish(a.headers, { id: randomUUID(), kind: 'post', content })).json().error?.code
  assert.equal(await code([block({ assetId: image })]), 'INVALID_ASSET')
  assert.equal(await code([{ type: 'image', assetId: video, alt: 'Not an image' }]), 'INVALID_ASSET')
  assert.equal(await code([block({ posterAssetId: video })]), 'INVALID_ASSET')
  assert.equal(await code([block({ assetId: foreign })]), 'INVALID_ASSET')
  assert.equal(await code([block(), block({ assetId: second })]), 'TOO_MANY_VIDEOS')
  assert.equal(await code([block({ description: '   ' })]), 'INVALID_VIDEO')
  assert.equal(await code([block({ chapters: [{ at: 2, title: 'After the end' }] })]), 'INVALID_VIDEO')
  assert.equal(
    await code([
      block({
        chapters: [
          { at: 1, title: 'B' },
          { at: 0, title: 'A' },
        ],
      }),
    ]),
    'INVALID_VIDEO',
  )
  const root = randomUUID()
  assert.equal(
    (
      await publish(a.headers, {
        id: root,
        kind: 'post',
        content: [{ type: 'text', text: 'A root for a video reply.' }],
      })
    ).statusCode,
    201,
  )
  const reply = await publish(a.headers, {
    id: randomUUID(),
    kind: 'reply',
    parentId: root,
    content: [block({ posterAssetId: image })],
  })
  assert.equal(reply.statusCode, 201, reply.body)
  assert.equal((await app.inject({ url: `/v1/assets/${image}`, headers: b.headers })).statusCode, 200)
})

test('quota, size, missing bytes and interrupted uploads fail without leaving staged files', async () => {
  const a = await identity()
  const auth = await app.timeline.authenticate(a.token)
  assert.ok(auth?.ok)
  async function* oversized() {
    for (let i = 0; i < 51; i++) yield Buffer.alloc(1024 * 1024)
  }
  const tooLarge = await app.timeline.uploadVideo(auth.value, Readable.from(oversized()))
  assert.equal(tooLarge.ok ? null : tooLarge.error.code, 'VIDEO_TOO_LARGE')
  assert.deepEqual(await staged(), [])

  const kept = (await upload(a.headers, mp4())).json().id
  await rm(join(media, a.org, `${kept}.mp4`))
  const missing = await app.inject({ url: `/v1/assets/${kept}`, headers: a.headers })
  assert.equal(missing.statusCode, 503)
  assert.equal(missing.json().error.code, 'MEDIA_UNAVAILABLE')

  await pool.query(
    "INSERT INTO assets(id,organization_id,actor_id,media_type,byte_size,sha256,width,height,duration_ms,has_audio) VALUES($1,$2,$3,'video/mp4',$4,$5,16,16,1000,false)",
    [randomUUID(), a.org, a.id, 2 * 1024 * 1024 * 1024, '0'.repeat(64)],
  )
  const quota = await upload(a.headers, mp4())
  assert.equal(quota.statusCode, 413)
  assert.equal(quota.json().error.code, 'MEDIA_QUOTA')
  assert.deepEqual(await staged(), [])
})

test('multi-megabyte base64 bodies are validated without overflowing the stack', async () => {
  const a = await identity()
  const large = await app.inject({
    method: 'POST',
    url: '/v1/assets/base64',
    headers: a.headers,
    payload: { filename: 'large.png', data: Buffer.alloc(6 * 1024 * 1024, 1).toString('base64') },
  })
  assert.equal(large.statusCode, 400, large.body)
  assert.equal(large.json().error.code, 'INVALID_IMAGE')
})
