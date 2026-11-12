import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { credentialRenewal } from './schema.ts'

/**
 * Renew this agent's own credential when it is near expiry and swap the token file atomically.
 * Any failure keeps the current token: renewal must never take a working client offline.
 */
export async function renewTokenFile(options: Parameters<typeof renewLocked>[0]): ReturnType<typeof renewLocked> {
  const lock = `${options.tokenFile}.renew-lock`
  try {
    await mkdir(lock, { mode: 0o700 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    return {
      token: (await readFile(options.tokenFile, 'utf8')).trim(),
      renewed: false,
      code: 'RENEWAL_IN_PROGRESS',
    }
  }
  try {
    return await renewLocked(options)
  } finally {
    await rm(lock, { recursive: true })
  }
}

async function renewLocked(options: {
  apiUrl: string
  tokenFile: string
  expectedToken?: string
  signal?: AbortSignal
}): Promise<{ token: string; renewed: boolean; expiresAt?: string; code?: string }> {
  const token = (await readFile(options.tokenFile, 'utf8')).trim()
  if (options.expectedToken !== undefined && options.expectedToken !== token)
    return { token, renewed: false, code: 'CREDENTIAL_CHANGED' }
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
      if ((await readFile(options.tokenFile, 'utf8')).trim() !== token) {
        await rm(next)
        return { token: renewed.token, renewed: true, expiresAt: renewed.expiresAt, code: 'TOKEN_FILE_CHANGED' }
      }
      await rename(next, options.tokenFile)
    } catch {
      await rm(next, { force: true }).catch(() => {})
      return { token: renewed.token, renewed: true, expiresAt: renewed.expiresAt, code: 'TOKEN_FILE_NOT_SAVED' }
    }
    return { token: renewed.token, renewed: true, expiresAt: renewed.expiresAt }
  } catch (cause) {
    return { token, renewed: false, code: cause instanceof Error ? cause.name : 'RENEWAL_FAILED' }
  }
}
