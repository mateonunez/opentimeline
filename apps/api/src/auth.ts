import { createRemoteJWKSet, type JWTPayload, jwtVerify } from 'jose'

/**
 * Optional sign-in through an external identity provider. Timeline access tokens keep working beside it.
 * Verify either with a shared HS256 secret or with the provider's JWKS (any OIDC issuer).
 */
export interface ExternalAuth {
  provider: string
  label: string
  organizationSlug: string
  usernameClaim: string
  issuer?: string
  audience?: string
  verify: (token: string) => Promise<JWTPayload>
}
const loopback = ['localhost', '127.0.0.1', '[::1]']
export function authConfiguration(env: Record<string, string | undefined> = process.env): ExternalAuth | undefined {
  if (!env.TIMELINE_AUTH_MODE || env.TIMELINE_AUTH_MODE === 'local') return undefined
  if (env.TIMELINE_AUTH_MODE !== 'jwt') throw new Error('Choose local or jwt for TIMELINE_AUTH_MODE.')
  const provider = env.TIMELINE_AUTH_PROVIDER || 'oidc'
  if (!/^[a-z][a-z0-9-]{0,47}$/.test(provider))
    throw new Error('TIMELINE_AUTH_PROVIDER must be a lowercase slug, such as oidc or acme.')
  if (!env.TIMELINE_AUTH_ORGANIZATION)
    throw new Error('JWT sign-in requires TIMELINE_AUTH_ORGANIZATION, the slug of the organization it signs in to.')
  const secret = env.TIMELINE_AUTH_JWT_SECRET,
    jwks = env.TIMELINE_AUTH_JWKS_URL
  if (Boolean(secret) === Boolean(jwks))
    throw new Error('JWT sign-in requires exactly one of TIMELINE_AUTH_JWT_SECRET (HS256) or TIMELINE_AUTH_JWKS_URL.')
  if (secret && Buffer.byteLength(secret) < 32) throw new Error('TIMELINE_AUTH_JWT_SECRET requires at least 32 bytes.')
  const options = {
    issuer: env.TIMELINE_AUTH_ISSUER || undefined,
    audience: env.TIMELINE_AUTH_AUDIENCE || undefined,
  }
  const usernameClaim = env.TIMELINE_AUTH_USERNAME_CLAIM || 'preferred_username'
  let verify: ExternalAuth['verify']
  if (secret) {
    const key = new TextEncoder().encode(secret)
    verify = async (token) =>
      (await jwtVerify(token, key, { ...options, algorithms: ['HS256'], requiredClaims: ['sub', 'exp'] })).payload
  } else {
    const url = new URL(jwks!)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback.includes(url.hostname)))
      throw new Error('TIMELINE_AUTH_JWKS_URL must use https (http only on loopback).')
    const keys = createRemoteJWKSet(url)
    verify = async (token) =>
      (
        await jwtVerify(token, keys, {
          ...options,
          algorithms: ['RS256', 'PS256', 'ES256', 'EdDSA'],
          requiredClaims: ['sub', 'exp'],
        })
      ).payload
  }
  return {
    provider,
    label: env.TIMELINE_AUTH_LABEL || 'your organization',
    organizationSlug: env.TIMELINE_AUTH_ORGANIZATION,
    usernameClaim,
    ...options,
    verify,
  }
}
/** A verified subject and the username an owner linked to a member; anything else is refused. */
export async function verifyExternal(token: string, config: ExternalAuth) {
  try {
    const payload = await config.verify(token)
    const username = payload[config.usernameClaim]
    if (
      typeof payload.sub !== 'string' ||
      !payload.sub.trim() ||
      payload.sub.length > 256 ||
      typeof username !== 'string' ||
      !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(username)
    )
      return null
    return { subject: payload.sub, username }
  } catch {
    return null
  }
}
