import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { artifactLimits, artifactText, artifactType } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { createArtifacts } from '../packages/events/src/artifacts.ts'
import { multipart } from './mp4-fixture.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
// A known key lets the tests sign links themselves, so expiry is checked apart from the signature.
const secret = randomBytes(24).toString('base64url')
process.env.TIMELINE_ARTIFACT_SECRET = secret
// pnpm test loads .env; the CSP and link assertions below need these origins, not a developer's own ports.
process.env.WEB_ORIGIN = 'http://127.0.0.1:4430'
process.env.TIMELINE_ARTIFACT_ORIGIN = 'http://127.0.0.1:4431'
const schema = `test_artifacts_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
const app = await buildApp(pool)
delete process.env.TIMELINE_ARTIFACT_SECRET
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
})
async function member(org: string, kind: 'human' | 'agent' = 'human', role = 'owner', responsible?: string) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, kind === 'human' ? 'Maya' : 'Builder', kind])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      role,
      responsible ?? null,
      kind === 'agent' ? JSON.stringify({ client: 'codex', instance: id, environment: 'local' }) : null,
    ],
  )
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest,scopes) VALUES($1,$2,$3,$4,$5)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
    kind === 'agent' ? ['read', 'publish'] : null,
  ])
  return { id, headers: { authorization: `Bearer ${token}` } }
}
async function workspace() {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const owner = await member(org)
  return {
    org,
    owner,
    peer: await member(org, 'human', 'member'),
    agent: await member(org, 'agent', 'member', owner.id),
  }
}
const upload = (headers: Record<string, string>, filename: string, bytes: Buffer) => {
  const body = multipart(bytes, filename, 'application/octet-stream', 'artifact')
  return app.inject({
    method: 'POST',
    url: '/v1/assets/artifact',
    headers: { ...headers, 'content-type': body.contentType },
    payload: body.payload,
  })
}
const get = (path: string, headers: Record<string, string> = {}) => app.inject({ url: path, headers })
const html = Buffer.from(
  '<!doctype html><title>Retention</title><style>body{color:red}</style><script>const marker="SCRIPT_ONLY_MARKER"</script><h1>Retention &amp; churn</h1><p>Day&nbsp;7 holds at 41%.</p>',
)
const pdf = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n')
const post = (assetId: string, extra: object[] = []) => ({
  id: randomUUID(),
  kind: 'post',
  content: [
    { type: 'artifact', assetId, title: 'Retention report', description: 'The weekly retention report, as HTML.' },
    ...extra,
  ],
})

test('an empty artifact secret, as Compose passes an unset one, means none; a short one is refused', () => {
  const unused = null as never
  assert.doesNotThrow(() => createArtifacts(pool, unused, unused, ''))
  assert.throws(() => createArtifacts(pool, unused, unused, 'short'), /at least 32 characters/)
})

test('artifact types come from the extension confirmed by the bytes, and HTML yields only its visible text', () => {
  assert.equal(artifactType('report.HTML', html), 'text/html')
  assert.equal(artifactType('report.pdf', pdf), 'application/pdf')
  assert.equal(artifactType('fake.pdf', Buffer.from('<html>not a pdf</html>')), null)
  assert.equal(artifactType('binary.txt', Buffer.from([0x68, 0x00, 0x69])), null)
  assert.equal(artifactType('latin.csv', Buffer.from([0x61, 0xe9, 0x62])), null, 'invalid UTF-8')
  assert.equal(artifactType('script.js', Buffer.from('alert(1)')), null)
  assert.equal(artifactType('noextension', Buffer.from('text')), null)
  assert.deepEqual(artifactText('text/html', html), {
    text: 'Retention Retention & churn Day 7 holds at 41%.',
    truncated: false,
  })
  assert.deepEqual(artifactText('application/pdf', pdf), { text: '', truncated: false })
  const long = artifactText('text/plain', Buffer.from(`é${'x'.repeat(artifactLimits.textBytes)}`))
  assert.equal(long.truncated, true)
  assert.ok(Buffer.byteLength(long.text) <= artifactLimits.textBytes)
  assert.ok(!long.text.endsWith('�'))
})

test('every artifact type uploads; disguised bytes, readers and oversized files are refused', async () => {
  const { owner, org } = await workspace()
  const reader = await member(org, 'human', 'reader')
  for (const [filename, bytes, mediaType] of [
    ['report.html', html, 'text/html'],
    ['report.htm', html, 'text/html'],
    ['report.pdf', pdf, 'application/pdf'],
    ['notes.md', Buffer.from('# Notes\n\nPlain words.'), 'text/markdown'],
    ['numbers.csv', Buffer.from('day,retained\n7,0.41\n'), 'text/csv'],
    ['data.json', Buffer.from('{"retained":0.41}'), 'application/json'],
    ['readme.txt', Buffer.from('Plain text.'), 'text/plain'],
  ] as const) {
    const uploaded = await upload(owner.headers, filename, bytes)
    assert.equal(uploaded.statusCode, 201, uploaded.body)
    assert.deepEqual(
      { mediaType: uploaded.json().mediaType, bytes: uploaded.json().bytes, filename: uploaded.json().filename },
      { mediaType, bytes: bytes.length, filename },
    )
  }
  const base64 = await app.inject({
    method: 'POST',
    url: '/v1/assets/artifact/base64',
    headers: owner.headers,
    payload: { filename: 'notes.md', data: Buffer.from('# From an agent').toString('base64') },
  })
  assert.equal(base64.statusCode, 201, base64.body)
  for (const [filename, bytes] of [
    ['fake.pdf', Buffer.from('<script>alert(1)</script>')],
    ['binary.txt', randomBytes(256)],
    ['page.svg', Buffer.from('<svg onload="alert(1)"/>')],
  ] as const)
    assert.equal((await upload(owner.headers, filename, bytes)).json().error.code, 'INVALID_ARTIFACT', filename)
  const large = await upload(owner.headers, 'big.txt', Buffer.alloc(artifactLimits.bytes + 1, 'a'))
  assert.equal(large.statusCode, 413)
  assert.equal(large.json().error.code, 'ARTIFACT_TOO_LARGE')
  assert.equal((await upload(owner.headers, 'max.txt', Buffer.alloc(artifactLimits.bytes, 'a'))).statusCode, 201)
  assert.equal((await upload(reader.headers, 'report.html', html)).statusCode, 403)
})

test('an artifact stays with its uploader until attached, then reaches members; other organizations never see it', async () => {
  const { owner, peer } = await workspace()
  const outsider = (await workspace()).owner
  const id = (await upload(owner.headers, 'report.html', html)).json().id
  for (const path of [`/v1/assets/${id}`, `/v1/assets/${id}/view`, `/v1/assets/${id}/text`]) {
    assert.equal((await get(path, owner.headers)).statusCode, 200, path)
    assert.equal((await get(path, peer.headers)).statusCode, 404, path)
  }
  assert.equal(
    (await app.inject({ method: 'POST', url: '/v1/events', headers: peer.headers, payload: post(id) })).json().error
      .code,
    'INVALID_ASSET',
  )
  const imageBlock = { ...post(id), content: [{ type: 'image', assetId: id, alt: 'Not an image' }] }
  assert.equal(
    (await app.inject({ method: 'POST', url: '/v1/events', headers: owner.headers, payload: imageBlock })).json().error
      .code,
    'INVALID_ASSET',
  )
  const five = post(
    id,
    Array.from({ length: 4 }, () => post(id).content[0]),
  )
  assert.equal(
    (await app.inject({ method: 'POST', url: '/v1/events', headers: owner.headers, payload: five })).json().error.code,
    'TOO_MANY_ARTIFACTS',
  )
  const published = await app.inject({ method: 'POST', url: '/v1/events', headers: owner.headers, payload: post(id) })
  assert.equal(published.statusCode, 201, published.body)
  for (const path of [`/v1/assets/${id}`, `/v1/assets/${id}/view`, `/v1/assets/${id}/text`]) {
    assert.equal((await get(path, peer.headers)).statusCode, 200, path)
    assert.equal((await get(path, outsider.headers)).statusCode, 404, path)
  }
  const found = await get('/v1/search?q=churn', peer.headers)
  assert.deepEqual(
    found.json().items.map((e: { id: string }) => e.id),
    [published.json().event.id],
  )
  assert.equal((await get('/v1/search?q=SCRIPT_ONLY_MARKER', peer.headers)).json().items.length, 0)
})

test('the API serves an artifact only as a download; its text is the extracted text', async () => {
  const { owner } = await workspace()
  const id = (
    await app.inject({
      method: 'POST',
      url: '/v1/assets/artifact/base64',
      headers: owner.headers,
      payload: { filename: 'q3 "final"\r\nx.html', data: html.toString('base64') },
    })
  ).json().id
  const download = await get(`/v1/assets/${id}`, owner.headers)
  assert.equal(download.headers['content-type'], 'application/octet-stream')
  assert.equal(
    download.headers['content-disposition'],
    `attachment; filename="q3 _final_x.html"; filename*=UTF-8''q3%20%22final%22x.html`,
  )
  assert.equal(download.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual(download.rawPayload, html)
  assert.deepEqual((await get(`/v1/assets/${id}/text`, owner.headers)).json(), {
    filename: 'q3 "final"x.html',
    mediaType: 'text/html',
    size: html.length,
    text: 'Retention Retention & churn Day 7 holds at 41%.',
    truncated: false,
  })
})

test('a signed link renders HTML in a CSP sandbox; tampered, borrowed and expired links are refused', async () => {
  const { owner, org } = await workspace()
  const id = (await upload(owner.headers, 'report.html', html)).json().id,
    other = (await upload(owner.headers, 'other.html', html)).json().id
  const view = (await get(`/v1/assets/${id}/view`, owner.headers)).json()
  assert.deepEqual(
    { mediaType: view.mediaType, filename: view.filename, size: view.size },
    { mediaType: 'text/html', filename: 'report.html', size: html.length },
  )
  const link = new URL(view.url)
  assert.equal(`${link.origin}${link.pathname}`, `http://127.0.0.1:4431/artifacts/${id}`)
  const expires = Date.parse(view.expiresAt) - Date.now()
  assert.ok(expires > 9 * 60_000 && expires <= 10 * 60_000)
  const page = await get(`${link.pathname}${link.search}`)
  assert.equal(page.statusCode, 200, page.body)
  assert.equal(page.headers['content-type'], 'text/html; charset=utf-8')
  assert.equal(
    page.headers['content-security-policy'],
    "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-ancestors http://127.0.0.1:4430",
  )
  assert.equal(page.headers['x-content-type-options'], 'nosniff')
  assert.equal(page.headers['referrer-policy'], 'no-referrer')
  assert.equal(page.headers['cache-control'], 'private, max-age=300')
  assert.deepEqual(page.rawPayload, html)

  const exp = link.searchParams.get('exp')!,
    sig = link.searchParams.get('sig')!
  const sign = (asset: string, at: string) =>
    createHmac('sha256', secret).update(`${org}:${asset}:${at}`).digest('base64url')
  assert.equal(sig, sign(id, exp), 'HMAC-SHA256 over organization, asset and expiry')
  const tampered = `${sig.slice(0, -2)}${sig.endsWith('AA') ? 'BB' : 'AA'}`
  const past = String(Math.floor(Date.now() / 1000) - 1)
  for (const path of [
    `/artifacts/${id}?exp=${exp}&sig=${tampered}`,
    `/artifacts/${other}?exp=${exp}&sig=${sig}`,
    `/artifacts/${id}?exp=${Number(exp) + 60}&sig=${sig}`,
    `/artifacts/${id}?exp=${past}&sig=${sign(id, past)}`,
    `/artifacts/${id}?exp=${exp}`,
    `/artifacts/${id}`,
    `/artifacts/${randomUUID()}?exp=${exp}&sig=${sig}`,
  ]) {
    const refused = await get(path)
    assert.equal(refused.statusCode, 403, path)
    assert.equal(refused.headers['content-security-policy'], undefined)
  }
  const open = async (asset: string) => {
    const signed = new URL((await get(`/v1/assets/${asset}/view`, owner.headers)).json().url)
    return get(`${signed.pathname}${signed.search}`)
  }
  const text = await open((await upload(owner.headers, 'notes.md', Buffer.from('<b>shown as text</b>'))).json().id)
  assert.equal(text.headers['content-type'], 'text/plain; charset=utf-8')
  assert.match(String(text.headers['content-security-policy']), /^sandbox /)
  const opened = await open((await upload(owner.headers, 'report.pdf', pdf)).json().id)
  assert.equal(opened.headers['content-type'], 'application/pdf')
  assert.equal(opened.headers['content-disposition'], `inline; filename="report.pdf"; filename*=UTF-8''report.pdf`)
  assert.equal(opened.headers['content-security-policy'], "frame-ancestors 'none'")
})

test('an agent cannot upload a document with a secret; a person may on their own deployment', async () => {
  const { owner, agent } = await workspace()
  // Assembled from parts so this file never holds a scannable secret itself.
  const token = ['ghp', '_', 'a1B2'.repeat(9)].join('')
  const leaky = Buffer.from(`<html><body><p>Deploy with ${token} today.</p></body></html>`)
  const refused = await upload(agent.headers, 'deploy.html', leaky)
  assert.equal(refused.statusCode, 400)
  assert.equal(refused.json().error.code, 'LEAK_GUARD')
  assert.match(refused.json().error.message, /^Artifact looks like it contains a GitHub token/)
  assert.doesNotMatch(refused.body, /a1B2a1B2/)
  assert.equal((await upload(agent.headers, 'clean.html', html)).statusCode, 201)
  assert.equal((await upload(owner.headers, 'deploy.html', leaky)).statusCode, 201)
})

test('new uploads keep their bytes in the asset store; offloading moves older rows and keeps them readable', async () => {
  const { blobStoreFromEnv } = await import('../packages/events/src/blob-store.ts')
  const { defaultMediaDir } = await import('../packages/events/src/service.ts')
  const { offloadAssets } = await import('../scripts/assets-offload.ts')
  const { owner } = await workspace()
  const id = (
    await app.inject({
      method: 'POST',
      url: '/v1/assets/artifact/base64',
      headers: owner.headers,
      payload: { filename: 'store.html', data: html.toString('base64') },
    })
  ).json().id
  const row = async (asset: string) =>
    (await pool.query('SELECT bytes,byte_size FROM assets WHERE id=$1', [asset])).rows[0]
  assert.equal((await row(id)).bytes, null, 'a new upload leaves no bytes in PostgreSQL')
  assert.deepEqual((await get(`/v1/assets/${id}`, owner.headers)).rawPayload, html)

  // A row written before the store: bytes in PostgreSQL, read from there until offloaded.
  await pool.query('UPDATE assets SET bytes=$2 WHERE id=$1', [id, html])
  const store = blobStoreFromEnv(defaultMediaDir())
  await store.remove([
    `${(await pool.query('SELECT organization_id FROM assets WHERE id=$1', [id])).rows[0].organization_id}/assets/${id}`,
  ])
  assert.deepEqual((await get(`/v1/assets/${id}`, owner.headers)).rawPayload, html)
  const moved = await offloadAssets(pool, store)
  assert.ok(moved.moved >= 1)
  assert.equal((await row(id)).bytes, null)
  assert.deepEqual((await get(`/v1/assets/${id}`, owner.headers)).rawPayload, html)
  assert.equal((await offloadAssets(pool, store, { dryRun: true })).count, 0, 'a second run has nothing left')
})

test('with a remote store, offloading also moves videos and leaves none on local disk (ADR 0068)', async () => {
  const { mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { blobKey, fileStore, routedStore, videoKey } = await import('../packages/events/src/blob-store.ts')
  const { offloadAssets } = await import('../scripts/assets-offload.ts')
  const { org, owner } = await workspace()
  const media = await mkdtemp(join(tmpdir(), 'timeline-local-')),
    bucket = await mkdtemp(join(tmpdir(), 'timeline-bucket-'))
  try {
    const id = randomUUID(),
      key = videoKey(org, id)
    await pool.query(
      "INSERT INTO assets(id,organization_id,actor_id,media_type,byte_size,sha256,width,height,duration_ms,has_audio) VALUES($1,$2,$3,'video/mp4',4,repeat('a',64),2,2,1000,false)",
      [id, org, owner.id],
    )
    await mkdir(join(media, org), { recursive: true })
    await writeFile(join(media, org, `${id}.mp4`), 'mp4!')
    const remote = { ...fileStore(bucket), kind: 's3' as const }
    // An image written to the media directory before the store went remote moves too (ADR 0072).
    const image = randomUUID(),
      imageKey = blobKey(org, image)
    await pool.query(
      "INSERT INTO assets(id,organization_id,actor_id,media_type,byte_size,sha256,width,height) VALUES($1,$2,$3,'image/webp',3,repeat('b',64),2,2)",
      [image, org, owner.id],
    )
    await mkdir(join(media, org, 'assets'), { recursive: true })
    await writeFile(join(media, org, 'assets', image), 'img')
    // Videos kept on local disk by their own store (ADR 0072) are never copied onto themselves and deleted.
    await offloadAssets(pool, routedStore({ assets: remote, videos: fileStore(media) }), { mediaDir: media })
    assert.equal(await fileStore(media).size(key), 4, 'a local video store keeps its videos')
    assert.equal(await remote.size(imageKey), 3, 'the image moved to the remote asset store')
    assert.equal(await fileStore(media).size(imageKey), null)
    assert.ok((await offloadAssets(pool, remote, { mediaDir: media })).moved >= 1)
    assert.equal(await remote.size(key), 4)
    assert.equal(await fileStore(media).size(key), null, 'the local copy goes once the store has it')
    assert.equal((await offloadAssets(pool, fileStore(media), { mediaDir: media })).moved, 0, 'files store: no-op')
  } finally {
    await rm(media, { recursive: true, force: true })
    await rm(bucket, { recursive: true, force: true })
  }
})
