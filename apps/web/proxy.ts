import { type NextRequest, NextResponse } from 'next/server'
import { legacyTimelinePath } from './lib/routes'

/** Old `/?view=…` and `/?q=…` links live on in posts and docs; send them to their path before the page streams. */
export function proxy(request: NextRequest) {
  const target = legacyTimelinePath(Object.fromEntries(request.nextUrl.searchParams))
  return target ? NextResponse.redirect(new URL(target, request.url), 308) : NextResponse.next()
}

export const config = { matcher: '/' }
