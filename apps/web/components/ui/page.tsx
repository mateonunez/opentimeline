'use client'
import { type ReactNode, useEffect, useRef } from 'react'

export interface PageNavGroup {
  label: string
  items: { href: string; label: ReactNode; current?: boolean }[]
}

/**
 * The frame of a page of settings-like content. With `nav`, grouped section links sit beside one column of content;
 * when the page is narrow they become pills that scroll sideways, with the current one kept in view.
 */
export function Page({ nav, navLabel, children }: { nav?: PageNavGroup[]; navLabel?: string; children: ReactNode }) {
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [])
  if (!nav) return <div className="ui-page">{children}</div>
  return (
    <div className="ui-page">
      <div className="ui-page-layout">
        <nav className="ui-page-nav" aria-label={navLabel} ref={navRef}>
          {nav.map((group) => {
            const id = `page-nav-${group.label.toLowerCase().replace(/\W+/g, '-')}`
            return (
              <div className="ui-page-nav-group" key={group.label}>
                <h2 id={id}>{group.label}</h2>
                <ul aria-labelledby={id}>
                  {group.items.map((item) => (
                    <li key={item.href}>
                      <a href={item.href} aria-current={item.current ? 'page' : undefined}>
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </nav>
        <div className="ui-page-content">{children}</div>
      </div>
    </div>
  )
}

/** The row at the top of a page: what it holds on the left (tabs, a count), its actions on the right. */
export function PageToolbar({ children, actions }: { children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="ui-page-toolbar">
      {children}
      {actions && <div className="ui-page-toolbar-actions">{actions}</div>}
    </div>
  )
}
