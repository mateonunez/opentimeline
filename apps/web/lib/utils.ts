import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
/** A role as people read it ("Owner"), never the stored value ("owner"). */
export const roleLabel = (role: string) => `${role.charAt(0).toUpperCase()}${role.slice(1)}`
