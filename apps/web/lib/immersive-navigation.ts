import { routes } from './routes.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function immersivePosition(query: Record<string, unknown>) {
  const { session, at, after, limit } = query
  if (typeof session !== 'string' || !uuid.test(session) || typeof at !== 'string' || !uuid.test(at)) return null
  if (after !== undefined && (typeof after !== 'string' || !/^(0|[1-9][0-9]{0,2})$/.test(after) || Number(after) > 499))
    return null
  if (typeof limit !== 'string' || !/^[1-9][0-9]?$/.test(limit) || Number(limit) > 50) return null
  return { session: session.toLowerCase(), at: at.toLowerCase(), after, limit }
}

export function immersivePositionHref({
  session,
  at,
  after,
  limit,
}: NonNullable<ReturnType<typeof immersivePosition>>) {
  return `${routes.feedScroll}?${new URLSearchParams({ session, at, limit, ...(after === undefined ? {} : { after }) })}`
}

export function immersiveReturnPath(value: unknown) {
  if (typeof value !== 'string' || value.length > 160 || !value.startsWith(`${routes.feedScroll}?`)) return null
  const params = new URLSearchParams(value.slice(routes.feedScroll.length + 1))
  const position = immersivePosition(Object.fromEntries(params))
  const canonical = position && immersivePositionHref(position)
  return value === canonical ? canonical : null
}

export function immersiveStoryHref(id: string, backTo: string) {
  return `${routes.event(id, true)}&${new URLSearchParams({ feedReturn: backTo })}`
}
