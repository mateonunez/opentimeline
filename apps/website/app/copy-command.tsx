'use client'
import { useState } from 'react'

/** A one-line command with a copy button; without clipboard access the text stays selectable. */
export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="command">
      <span className="command-prompt" aria-hidden="true">
        $
      </span>
      <code>{command}</code>
      <button
        type="button"
        aria-label={copied ? 'Copied' : 'Copy command'}
        onClick={() =>
          navigator.clipboard
            .writeText(command)
            .then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1600)
            })
            .catch(() => {})
        }
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
