import { clientApi } from './client-api'

const recent = new Map<string, number>()
/** Counts that the reader used a feature preview, at most once a minute per preview; failures are ignored. */
export function recordPreviewUse(key: string) {
  const now = Date.now()
  if (now - (recent.get(key) ?? 0) < 60_000) return
  recent.set(key, now)
  void clientApi('feature-previews/usage', 'POST', { key }).catch(() => {})
}
