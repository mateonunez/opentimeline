import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { authConfiguration, verifyExternal } from '../apps/api/src/auth.ts'

const secret = 'local-test-signing-secret-with-32-bytes-minimum'
const base = {
  TIMELINE_AUTH_MODE: 'jwt',
  TIMELINE_AUTH_ORGANIZATION: 'test',
  TIMELINE_AUTH_ISSUER: 'test-auth',
  TIMELINE_AUTH_AUDIENCE: 'test-timeline',
  TIMELINE_AUTH_USERNAME_CLAIM: 'username',
}
const claims = {
  sub: 'stable-subject',
  username: 'testowner',
  exp: Math.floor(Date.now() / 1000) + 300,
  iss: 'test-auth',
  aud: 'test-timeline',
}
async function token(payload: Record<string, unknown>, signingKey = secret, alg = 'HS256') {
  return new SignJWT(payload).setProtectedHeader({ alg }).sign(new TextEncoder().encode(signingKey))
}
test('shared-secret sign-in requires signature, expiry, subject, username and configured issuer/audience', async () => {
  const config = authConfiguration({ ...base, TIMELINE_AUTH_JWT_SECRET: secret })!
  assert.deepEqual(await verifyExternal(await token(claims), config), {
    subject: 'stable-subject',
    username: 'testowner',
  })
  for (const payload of [
    { ...claims, exp: 1 },
    { ...claims, sub: '' },
    { ...claims, username: undefined },
    { ...claims, exp: undefined },
    { ...claims, iss: 'another-auth' },
    { ...claims, aud: 'another-app' },
    { ...claims, nbf: claims.exp + 300 },
    { ...claims, username: 'Test Owner' },
  ])
    assert.equal(await verifyExternal(await token(payload), config), null)
  assert.equal(await verifyExternal(await token(claims, 'a-different-test-key-with-32-bytes'), config), null)
  assert.equal(await verifyExternal(await token(claims, secret, 'HS384'), config), null)
  assert.equal(await verifyExternal('not.a.jwt', config), null)
})
test('OIDC sign-in verifies against the provider JWKS and reads the configured username claim', async () => {
  const { publicKey, privateKey } = await generateKeyPair('ES256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'ES256' }
  const server = createServer((_, response) => response.end(JSON.stringify({ keys: [jwk] })))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    const config = authConfiguration({
      ...base,
      TIMELINE_AUTH_USERNAME_CLAIM: 'preferred_username',
      TIMELINE_AUTH_JWKS_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/jwks`,
    })!
    const signed = await new SignJWT({ ...claims, username: undefined, preferred_username: 'ada' })
      .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
      .sign(privateKey)
    assert.deepEqual(await verifyExternal(signed, config), { subject: 'stable-subject', username: 'ada' })
    assert.equal(await verifyExternal(await token(claims), config), null, 'A shared-secret token cannot pass the JWKS')
  } finally {
    server.close()
  }
})
test('external sign-in is opt-in, names its provider and fails closed when incomplete', () => {
  assert.equal(authConfiguration({}), undefined)
  assert.equal(authConfiguration({ TIMELINE_AUTH_MODE: 'local', TIMELINE_AUTH_JWT_SECRET: secret }), undefined)
  assert.throws(() => authConfiguration({ TIMELINE_AUTH_MODE: 'permissive' }), /Choose/)
  assert.throws(
    () => authConfiguration({ TIMELINE_AUTH_MODE: 'jwt', TIMELINE_AUTH_JWT_SECRET: secret }),
    /ORGANIZATION/,
  )
  assert.throws(() => authConfiguration(base), /exactly one/)
  assert.throws(() => authConfiguration({ ...base, TIMELINE_AUTH_JWT_SECRET: 'short' }), /32 bytes/)
  assert.throws(() => authConfiguration({ ...base, TIMELINE_AUTH_JWKS_URL: 'http://idp.example/jwks' }), /https/)
  assert.throws(
    () => authConfiguration({ ...base, TIMELINE_AUTH_JWT_SECRET: secret, TIMELINE_AUTH_PROVIDER: 'Acme SSO' }),
    /slug/,
  )
  const config = authConfiguration({
    ...base,
    TIMELINE_AUTH_JWT_SECRET: secret,
    TIMELINE_AUTH_PROVIDER: 'acme',
    TIMELINE_AUTH_LABEL: 'Acme',
  })!
  assert.deepEqual([config.provider, config.label, config.organizationSlug], ['acme', 'Acme', 'test'])
  assert.equal(
    authConfiguration({ ...base, TIMELINE_AUTH_JWT_SECRET: secret, TIMELINE_AUTH_USERNAME_CLAIM: '' })?.usernameClaim,
    'preferred_username',
    'The OIDC standard claim is the default',
  )
})
