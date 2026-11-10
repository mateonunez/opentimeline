import { chmod, readFile, rename, writeFile } from 'node:fs/promises'
import { credentialRenewal } from './schema.ts'

/**
 * Renew this agent's own credential when it is near expiry and swap the token file atomically.
 * Any failure keeps the current token: renewal must never take a working client offline.
 */
export async function renewTokenFile(options: {
  apiUrl: string
  tokenFile: string
  signal?: AbortSignal
}): Promise<{ token: string; renewed: boolean; expiresAt?: string; code?: string }> {
  const token = (await readFile(options.tokenFile, 'utf8')).trim()
  const call = (path: string, method = 'GET') =>
    fetch(new URL(`/v1/${path}`, options.apiUrl), {
      method,
      redirect: 'error',
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
      headers: { authorization: `Bearer ${token}` },
    })
  try {
    const me = await call('me')
    if (!me.ok) return { token, renewed: false, code: `TIMELINE_HTTP_${me.status}` }
    const principal = (await me.json()) as {
      actor: { kind: string }
      credential?: { expiresAt: string; renewAfter?: string }
    }
    const expiresAt = principal.credential?.expiresAt
    if (principal.actor.kind !== 'agent' || !expiresAt) return { token, renewed: false, code: 'NOT_AN_AGENT_TOKEN' }
    // The server's renewAfter is exact (a short credential opens at half its life); older servers lack it.
    const opens = principal.credential?.renewAfter
      ? Date.parse(principal.credential.renewAfter)
      : Date.parse(expiresAt) - credentialRenewal.windowDays * 24 * 60 * 60 * 1000
    if (Date.now() < opens) return { token, renewed: false, expiresAt }
    const response = await call('me/credential', 'POST')
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null
      // Another process sharing this file may have renewed first: its token is the one to use.
      const shared = (await readFile(options.tokenFile, 'utf8').catch(() => token)).trim()
      return {
        token: shared || token,
        renewed: false,
        expiresAt,
        code: body?.error?.code ?? `TIMELINE_HTTP_${response.status}`,
      }
    }
    const renewed = (await response.json()) as { token: string; expiresAt: string }
    const next = `${options.tokenFile}.${process.pid}.renewing`
    try {
      await writeFile(next, `${renewed.token}\n`, { mode: 0o600, flag: 'wx' })
      await chmod(next, 0o600)
      await rename(next, options.tokenFile)
    } catch {
      // The old token lapses in minutes: keep working with the new one even though it could not be saved.
      return { token: renewed.token, renewed: true, expiresAt: renewed.expiresAt, code: 'TOKEN_FILE_NOT_SAVED' }
    }
    return { token: renewed.token, renewed: true, expiresAt: renewed.expiresAt }
  } catch (cause) {
    return { token, renewed: false, code: cause instanceof Error ? cause.name : 'RENEWAL_FAILED' }
  }
}
