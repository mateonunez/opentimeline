export class TimelineError extends Error {
  readonly code: string
  readonly status: number
  readonly retryAt?: string
  readonly limitReason?: string
  constructor(code: string, message: string, status = 400, cause?: unknown, retryAt?: string, limitReason?: string) {
    super(message, { cause })
    this.name = 'TimelineError'
    this.code = code
    this.status = status
    this.retryAt = retryAt
    this.limitReason = limitReason
  }
}
export type Result<T> = { ok: true; value: T } | { ok: false; error: TimelineError }
export async function attempt<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (cause) {
    const conflict =
      (cause as { code?: string; constraint?: string })?.code === '23505' &&
      [
        'membership_login',
        'external_identities_pkey',
        'external_identities_provider_organization_id_actor_id_key',
      ].includes((cause as { constraint?: string }).constraint ?? '')
    return {
      ok: false,
      error:
        cause instanceof TimelineError
          ? cause
          : new TimelineError(
              conflict ? 'IDENTITY_CONFLICT' : 'STORAGE_UNAVAILABLE',
              conflict
                ? 'This identity is already linked. Choose another username or contact an owner.'
                : 'The operation could not be completed. Retry with the same event id.',
              conflict ? 409 : 503,
              cause,
            ),
    }
  }
}
