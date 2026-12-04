import 'server-only'
import { externalSessionCookie } from './timeline-request'

/**
 * External sign-in as configured for this deployment, or null when people sign in with Timeline access tokens only.
 * Login and logout URLs may contain `{return}`, replaced with the encoded address to come back to.
 */
export function externalAuth(env: Record<string, string | undefined> = process.env) {
  if (env.TIMELINE_AUTH_MODE !== 'jwt') return null
  const origin = env.WEB_ORIGIN ?? 'http://127.0.0.1:4430'
  const fill = (template: string | undefined, target: string) =>
    template ? template.replaceAll('{return}', encodeURIComponent(target)) : undefined
  return {
    label: env.TIMELINE_AUTH_LABEL || 'your organization',
    cookie: externalSessionCookie(env),
    loginUrl: fill(env.TIMELINE_AUTH_LOGIN_URL, origin),
    logoutUrl: fill(env.TIMELINE_AUTH_LOGOUT_URL, `${origin}/login`),
  }
}
