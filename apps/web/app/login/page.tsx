import { LoginForm } from '@/components/login-form'
import { externalAuth } from '@/lib/external-auth'
export default function Login() {
  const external = externalAuth()
  return <LoginForm external={external?.loginUrl ? { href: external.loginUrl, label: external.label } : undefined} />
}
