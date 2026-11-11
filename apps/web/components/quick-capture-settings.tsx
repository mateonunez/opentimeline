'use client'
import { useEffect, useRef, useState } from 'react'
import { bookmarklet } from '@/lib/quick-capture'
import { SettingsCard, SettingsRow } from './settings-card'
import { Button } from './ui/button'

/**
 * Settings → Quick capture (ADR 0059): every way to put something on Timeline without opening it first. Each one
 * opens a draft to finish; nothing is published until Post.
 */
export function QuickCaptureSettings() {
  const [origin, setOrigin] = useState(''),
    [copied, setCopied] = useState(''),
    link = useRef<HTMLAnchorElement>(null)
  useEffect(() => setOrigin(location.origin), [])
  // React refuses javascript: URLs in props; the bookmarklet is set on the element directly.
  useEffect(() => {
    if (origin) link.current?.setAttribute('href', bookmarklet(origin))
  }, [origin])
  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(label)
    } catch {
      setCopied('')
    }
  }
  const shortcutUrl = `${origin}/share?text=`
  return (
    <div className="quick-capture">
      <p className="quick-capture-note">Every way opens a draft; nothing is published until you choose Post.</p>
      <SettingsCard
        title="Bookmarklet"
        description="Start a post from any page with its title, address and any text you selected."
        footer={
          <>
            <p className="settings-card-status" role="status">
              {copied === 'bookmarklet' ? 'Copied the bookmarklet.' : ''}
            </p>
            <Button size="sm" disabled={!origin} onClick={() => void copy('bookmarklet', bookmarklet(origin))}>
              Copy bookmarklet
            </Button>
          </>
        }
      >
        <SettingsRow label="Bookmark button" help="Drag the button to your bookmarks bar, then click it on any page.">
          {/* The real href (javascript:) is set on mount; dragged to the bookmarks bar, it becomes the bookmarklet. */}
          <a
            ref={link}
            href="#quick-capture"
            className="ui-button ui-button-solid ui-button-sm quick-capture-bookmarklet"
          >
            Share to Timeline
          </a>
        </SettingsRow>
      </SettingsCard>
      <SettingsCard
        title="Chrome extension"
        description="Share the page, a selection, a link or an image from the toolbar or a right-click."
      >
        <SettingsRow label="Share the page">
          <kbd>Alt+Shift+T</kbd>
        </SettingsRow>
        <SettingsRow label="Share a screenshot">
          <kbd>Alt+Shift+S</kbd>
        </SettingsRow>
        <details className="settings-disclosure settings-learn-more">
          <summary>How to install</summary>
          <p>
            In <code>chrome://extensions</code>, turn on Developer mode, choose Load unpacked and pick the{' '}
            <code>apps/extension</code> folder of this repository. It holds no credentials and only opens this Timeline.
          </p>
        </details>
      </SettingsCard>
      <SettingsCard
        title="Share menu on a Mac or iPhone"
        description="A Shortcut that sends shared text and links to a new draft."
        footer={
          <>
            <p className="settings-card-status" role="status">
              {copied === 'address' ? 'Copied the address.' : ''}
            </p>
            <Button size="sm" disabled={!origin} onClick={() => void copy('address', shortcutUrl)}>
              Copy address
            </Button>
          </>
        }
      >
        <ol className="quick-capture-steps">
          <li>In Shortcuts, create a shortcut named “Timeline” and turn on Show in Share Sheet for text and URLs.</li>
          <li>Add URL Encode on the Shortcut Input.</li>
          <li>
            Add Open URLs with <code>{shortcutUrl || '…/share?text='}</code> followed by the URL Encoded Text.
          </li>
        </ol>
        <p className="quick-capture-note">
          The phone must reach this Timeline over HTTPS; an address like 127.0.0.1 works only on this computer.
        </p>
      </SettingsCard>
      <SettingsCard
        title="Installed app"
        description="On Android and ChromeOS, install Timeline from the browser menu to share images, videos and documents from other apps."
      />
      <SettingsCard
        title="While writing"
        description="Paste a link for a link card, spreadsheet rows for a table, or drop images and files to attach them."
      />
    </div>
  )
}
