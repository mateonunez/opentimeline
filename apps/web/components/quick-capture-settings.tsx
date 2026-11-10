'use client'
import { useEffect, useRef, useState } from 'react'
import { bookmarklet } from '@/lib/quick-capture'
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
    <div className="management-page quick-capture">
      <section className="management-section">
        <h2>Quick capture</h2>
        <p>
          Put something on Timeline from wherever you are. Each way opens your draft with it, ready to finish; nothing
          is published until you choose Post, and images still need a description.
        </p>
      </section>
      <section className="management-section">
        <h3>With the Chrome extension</h3>
        <p>
          Share the page, a selection, a link or an image from the toolbar, a right-click or Alt+Shift+T, and a
          screenshot with Alt+Shift+S. In <code>chrome://extensions</code>, turn on Developer mode, choose Load unpacked
          and pick the <code>apps/extension</code> folder of this repository. It holds no credentials and only opens
          this Timeline.
        </p>
      </section>
      <section className="management-section">
        <h3>From any page in your browser</h3>
        <p>
          Drag this button to your bookmarks bar. On any page, click it to start a post with the page’s title and
          address, plus any text you selected.
        </p>
        <div className="quick-capture-actions">
          {/* The real href (javascript:) is set on mount; dragged to the bookmarks bar, it becomes the bookmarklet. */}
          <a
            ref={link}
            href="#quick-capture"
            className="ui-button ui-button-solid ui-button-md quick-capture-bookmarklet"
          >
            Share to Timeline
          </a>
          <Button variant="outline" disabled={!origin} onClick={() => void copy('bookmarklet', bookmarklet(origin))}>
            Copy bookmarklet
          </Button>
        </div>
      </section>
      <section className="management-section">
        <h3>From the share menu on a Mac or iPhone</h3>
        <ol>
          <li>In Shortcuts, create a shortcut named “Timeline” and turn on Show in Share Sheet for text and URLs.</li>
          <li>Add URL Encode on the Shortcut Input.</li>
          <li>
            Add Open URLs with <code>{shortcutUrl || '…/share?text='}</code> followed by the URL Encoded Text.
          </li>
        </ol>
        <div className="quick-capture-actions">
          <Button variant="outline" disabled={!origin} onClick={() => void copy('address', shortcutUrl)}>
            Copy address
          </Button>
        </div>
        <p className="quick-capture-note">
          The phone must reach this Timeline over HTTPS; an address like 127.0.0.1 works only on this computer.
        </p>
      </section>
      <section className="management-section">
        <h3>Install the app</h3>
        <p>
          On Android and ChromeOS, install Timeline from the browser menu. It then appears when you share from other
          apps, with images, a video or documents attached. iOS and Chrome on macOS do not offer this to web apps.
        </p>
      </section>
      <section className="management-section">
        <h3>While writing</h3>
        <p>
          Paste a link into an empty post and it becomes a link card. Paste rows copied from a spreadsheet and the table
          tool opens with them filled in. Drop or paste images and files to attach them.
        </p>
      </section>
      <p className="quick-capture-note" role="status">
        {copied ? `Copied the ${copied}.` : ''}
      </p>
    </div>
  )
}
