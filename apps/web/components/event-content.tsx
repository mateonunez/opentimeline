'use client'
import {
  type ArtifactBlock,
  type ContentBlock,
  embedSource,
  type TimelineEvent,
  timecode,
  type VideoBlock,
} from '@opentimeline/events'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode,
  FileJson,
  FileSpreadsheet,
  FileText,
  Play,
} from 'lucide-react'
import Image from 'next/image'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/input'
import { textArtifactBlock } from '@/lib/artifact-preview'
import { clientApi } from '@/lib/client-api'
import { timelineDate } from '@/lib/date'
import { EventChart } from './event-chart'
import { MarkdownText } from './markdown'

type Props = {
  content: ContentBlock[]
  compact?: boolean
  full?: boolean
  outline?: boolean
  edition?: TimelineEvent['readingEdition']
}
export function EventContent({ edition, ...props }: Props) {
  if (!edition) return <EventBody {...props} />
  return (
    <div className="reading-edition">
      <EventBody {...props} content={edition.content} />
      <details className="reading-original">
        <summary>
          Original report <span>Reading layout by {edition.editor.author.name}</span>
        </summary>
        <EventBody {...props} full outline={false} />
      </details>
    </div>
  )
}
function EventBody({ content, compact = false, full = false, outline = false }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [sections, setSections] = useState<{ id: string; title: string }[]>([])
  const body = useRef<HTMLDivElement>(null)
  const scope = useId()
  useEffect(() => {
    if (!outline || !full || !body.current || !content.length) return
    const headings = [
      ...body.current.querySelectorAll<HTMLElement>('.event-prose .event-markdown :is(h2, h3, h4, h5, h6)'),
    ]
    setSections(
      headings.flatMap((heading, index) => {
        const title = heading.textContent?.trim()
        if (!title) return []
        heading.id = `section-${scope.replaceAll(':', '')}-${index}`
        heading.tabIndex = -1
        return [{ id: heading.id, title }]
      }),
    )
  }, [content, full, outline, scope])
  const firstText = content.find((block) => block.type === 'text')
  const attachments = content.filter((block) => block.type !== 'text').length
  if (compact && !expanded && (attachments > 0 || content.length > 1))
    return (
      <div className="event-content compact-content">
        {firstText && <Content block={firstText} />}
        <button type="button" className="content-disclosure" aria-expanded={false} onClick={() => setExpanded(true)}>
          <ChevronDown size={16} />
          Show full post{attachments > 0 ? ` · ${attachments} ${attachments === 1 ? 'attachment' : 'attachments'}` : ''}
        </button>
      </div>
    )
  // The first image of the reading body is usually the largest paint above the fold.
  const leadImage = outline && full ? content.findIndex((block) => block.type === 'image') : -1
  const images = content.filter((block): block is ImageBlock => block.type === 'image')
  return (
    <div className={`event-content${outline && full ? ' reading-content' : ''}`} ref={body}>
      {outline && full && sections.length >= 2 && (
        <details className="reading-outline">
          <summary>
            On this page <span>{sections.length} sections</span>
          </summary>
          <nav aria-label="Post sections">
            <ol>
              {sections.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`}>{section.title}</a>
                </li>
              ))}
            </ol>
          </nav>
        </details>
      )}
      {content.map((block, position) => (
        <Content
          // Content is immutable once published; position also distinguishes identical blocks.
          // biome-ignore lint/suspicious/noArrayIndexKey: immutable ordered content blocks
          key={position}
          block={block}
          truncate={!full && !expanded}
          eager={position === leadImage}
          images={images}
        />
      ))}
      {compact && expanded && (
        <button type="button" className="content-disclosure" aria-expanded={true} onClick={() => setExpanded(false)}>
          Collapse post
        </button>
      )}
    </div>
  )
}
type ImageBlock = Extract<ContentBlock, { type: 'image' }>
function Content({
  block,
  truncate = true,
  eager = false,
  images = [],
}: {
  block: ContentBlock
  truncate?: boolean
  eager?: boolean
  /** The contribution's images, so the viewer can step through them. */
  images?: ImageBlock[]
}) {
  const copyField = useRef<HTMLTextAreaElement>(null)
  const [open, setOpen] = useState(false),
    [copied, setCopied] = useState(false),
    [imageError, setImageError] = useState(false),
    [imageAttempt, setImageAttempt] = useState(0)
  if (block.type === 'evidence')
    return (
      <details className="content-evidence">
        <summary>
          <ChevronDown size={16} aria-hidden="true" />
          <span>
            <strong>{block.title}</strong>
            <small>
              {block.source.label} · Captured {timelineDate(block.source.capturedAt, 'date', 'UTC')}
            </small>
          </span>
        </summary>
        <div className="evidence-body">
          <p className="field-help">Captured source material. No live query or action runs here.</p>
          <div className="event-markdown">
            <MarkdownText text={block.text} />
          </div>
          <footer>
            <a href={block.source.url} target="_blank" rel="noopener noreferrer">
              {block.source.label} <ExternalLink size={14} aria-hidden="true" />
            </a>
            <span>
              Captured <time dateTime={block.source.capturedAt}>{block.source.capturedAt}</time>
            </span>
            {block.source.updatedAt && (
              <span>
                Source updated <time dateTime={block.source.updatedAt}>{block.source.updatedAt}</time>
              </span>
            )}
          </footer>
        </div>
      </details>
    )
  if (block.type === 'table')
    return (
      <figure className="content-chart">
        <figcaption>
          <strong>{block.title}</strong>
        </figcaption>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: wide tables need keyboard scrolling */}
        <section className="chart-table-scroll content-table" tabIndex={0} aria-label={`${block.title} data`}>
          <table>
            {/* The figcaption shows the title; the caption names the table for screen readers. */}
            <caption className="visually-hidden">{block.title}</caption>
            <thead>
              <tr>
                {block.columns.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, i) => (
                <tr key={String(i)}>
                  {row.map((v, j) => (
                    <td key={block.columns[j]} className={typeof v === 'number' ? 'numeric' : undefined}>
                      {v === null ? 'Not measured' : v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <footer>
          Source:{' '}
          {block.source.url ? (
            <a href={block.source.url} target="_blank" rel="noreferrer">
              {block.source.label}
            </a>
          ) : (
            block.source.label
          )}
        </footer>
      </figure>
    )
  if (block.type === 'chart') return <EventChart block={block} />
  if (block.type === 'text')
    return (
      <div className="event-prose">
        {block.format === 'markdown' ? (
          <div
            className={`event-markdown${truncate && block.text.length > 600 && !open ? ' event-markdown-preview' : ''}`}
          >
            <MarkdownText text={block.text} />
          </div>
        ) : (
          <p className="event-text">
            {truncate && block.text.length > 600 && !open ? `${block.text.slice(0, 600).trimEnd()}…` : block.text}
          </p>
        )}
        {truncate && block.text.length > 600 && (
          <button type="button" className="content-disclosure" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Show less' : 'Read more'}
          </button>
        )}
      </div>
    )
  if (block.type === 'prompt' || block.type === 'code')
    return (
      <section className="content-code">
        <header>
          <span>{block.type === 'prompt' ? block.title || 'Prompt' : block.language || 'Code'}</span>
          <button
            type="button"
            aria-label={`Copy ${block.type}`}
            onClick={async (e) => {
              e.currentTarget.focus({ preventScroll: true })
              try {
                await navigator.clipboard.writeText(block.text)
                setCopied(true)
                setTimeout(() => setCopied(false), 2000)
              } catch {
                setCopied(false)
                setOpen(true)
              }
            }}
          >
            <Copy size={14} />
            {copied ? 'Copied' : 'Copy'}
          </button>
        </header>
        <pre>
          <code>{block.text}</code>
        </pre>
        {block.type === 'prompt' && <p>Shared for discussion. Nothing runs automatically.</p>}
        <span className="visually-hidden" role="status">
          {copied ? `${block.type === 'prompt' ? 'Prompt' : 'Code'} copied.` : ''}
        </span>
        <Dialog open={open} onClose={() => setOpen(false)} title={`Copy ${block.type}`}>
          <p>Clipboard access is blocked. Select the text, then use your device’s Copy action.</p>
          <label>
            {block.type === 'prompt' ? 'Prompt to copy' : 'Code to copy'}
            <Textarea ref={copyField} value={block.text} readOnly rows={10} onFocus={(e) => e.currentTarget.select()} />
          </label>
          <Button
            onClick={() => {
              copyField.current?.focus()
              copyField.current?.select()
            }}
          >
            Select all
          </Button>
        </Dialog>
      </section>
    )
  if (block.type === 'image')
    return (
      <figure className="content-image">
        {imageError ? (
          <div className="image-error" role="status">
            <p>This image could not be loaded.</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setImageError(false)
                setImageAttempt((n) => n + 1)
              }}
            >
              Retry image
            </Button>
          </div>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.focus({ preventScroll: true })
              setOpen(true)
            }}
            aria-label={`Enlarge image: ${block.alt || 'Draft image'}`}
          >
            <Image
              src={`/api/timeline/assets/${block.assetId}?attempt=${imageAttempt}`}
              alt={block.alt || 'Image preview. Add a description before publishing.'}
              width={1200}
              height={800}
              unoptimized
              loading={eager ? 'eager' : undefined}
              onError={() => setImageError(true)}
            />
          </button>
        )}
        {block.caption && <figcaption>{block.caption}</figcaption>}
        {open && (
          <ImageViewer
            images={images.some((i) => i.assetId === block.assetId) ? images : [block]}
            start={block.assetId}
            onClose={() => setOpen(false)}
          />
        )}
      </figure>
    )
  if (block.type === 'video') return <VideoContent block={block} />
  if (block.type === 'artifact') return <ArtifactContent block={block} />
  if (block.type === 'link')
    return (
      <a className="content-link" href={block.url} target="_blank" rel="noopener noreferrer">
        <span>
          {new URL(block.url).hostname}
          <ExternalLink size={14} />
        </span>
        <strong>{block.title || block.url}</strong>
        {block.description && <p>{block.description}</p>}
      </a>
    )
  const src = embedSource(block.url)
  return (
    <figure className="content-embed">
      {open && src ? (
        <iframe
          src={src}
          title={block.title}
          sandbox="allow-scripts allow-same-origin allow-presentation"
          allow="fullscreen; picture-in-picture"
          referrerPolicy="no-referrer"
          allowFullScreen
        />
      ) : (
        <button type="button" onClick={() => setOpen(true)}>
          <Play size={24} />
          <strong>{block.title}</strong>
          <span>Load video from {new URL(block.url).hostname}</span>
        </button>
      )}
      <figcaption>
        <a href={block.url} target="_blank" rel="noopener noreferrer">
          Open original <ExternalLink size={12} />
        </a>
        {open && (
          <button type="button" onClick={() => setOpen(false)}>
            Unload video
          </button>
        )}
      </figcaption>
    </figure>
  )
}
function VideoContent({ block }: { block: VideoBlock }) {
  const player = useRef<HTMLVideoElement>(null)
  const description = useId()
  const [failed, setFailed] = useState(false),
    [attempt, setAttempt] = useState(0)
  return (
    <figure className="content-video">
      {failed ? (
        <div className="image-error" role="status">
          <p>This video could not be loaded. Your connection or access may have changed.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setFailed(false)
              setAttempt((n) => n + 1)
            }}
          >
            Retry video
          </Button>
        </div>
      ) : (
        // A poster stands in until the reader presses play; without one only the header bytes load.
        // biome-ignore lint/a11y/useMediaCaption: authored transcripts are offered below; captions are not yet a contract field.
        <video
          key={attempt}
          ref={player}
          controls
          playsInline
          preload={block.posterAssetId ? 'none' : 'metadata'}
          poster={block.posterAssetId ? `/api/timeline/assets/${block.posterAssetId}` : undefined}
          // Without a poster, the first frame stands in rather than an empty grey box.
          src={`/api/timeline/assets/${block.assetId}${attempt ? `?attempt=${attempt}` : ''}${block.posterAssetId ? '' : '#t=0.1'}`}
          aria-describedby={description}
          onError={() => setFailed(true)}
        />
      )}
      <figcaption id={description}>{block.description}</figcaption>
      {block.chapters && !failed && (
        <ol className="video-chapters" aria-label="Chapters">
          {block.chapters.map((chapter) => (
            <li key={chapter.at}>
              <button
                type="button"
                onClick={() => {
                  const video = player.current
                  if (!video) return
                  video.currentTime = chapter.at
                  void video.play().catch(() => {})
                }}
              >
                <time>{timecode(chapter.at)}</time>
                <span>{chapter.title}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {block.transcript && (
        <details className="video-transcript">
          <summary>Transcript</summary>
          <p>{block.transcript}</p>
        </details>
      )}
    </figure>
  )
}
type ArtifactView = { url: string; expiresAt: string; mediaType: string; filename: string; size: number }
const artifactKinds: Record<string, [string, typeof FileText]> = {
  'text/html': ['HTML', FileCode],
  'application/pdf': ['PDF', FileText],
  'text/markdown': ['Markdown', FileText],
  'text/csv': ['CSV', FileSpreadsheet],
  'application/json': ['JSON', FileJson],
  'text/plain': ['Text', FileText],
}
const fileSize = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`
/** Supplied HTML renders only on the sandboxed artifact origin (ADR 0032); text artifacts preview in place. */
function ArtifactContent({ block }: { block: ArtifactBlock }) {
  const [view, setView] = useState<ArtifactView | null>(null),
    [preview, setPreview] = useState<string | null>(null),
    [text, setText] = useState<{ block: ContentBlock; truncated: boolean } | null>(null),
    [error, setError] = useState('')
  useEffect(() => {
    let live = true
    clientApi<ArtifactView>(`assets/${block.assetId}/view`).then(
      (found) => live && setView(found),
      () => live && setError('This artifact could not be loaded. Your connection or access may have changed.'),
    )
    return () => {
      live = false
    }
  }, [block.assetId])
  // Signed links expire after ten minutes, so Preview and Open each ask for a fresh one.
  async function fresh() {
    const found = await clientApi<ArtifactView>(`assets/${block.assetId}/view`)
    setView(found)
    return found.url
  }
  const [kind, Icon] = artifactKinds[view?.mediaType ?? ''] ?? ['File', FileText]
  async function openInTab() {
    setError('')
    // Opened during the click so popup blockers allow it; the opener link is cut before the document loads.
    const tab = window.open('', '_blank')
    if (tab) tab.opener = null
    try {
      const url = await fresh()
      if (tab) tab.location.replace(url)
      else window.open(url, '_blank', 'noopener,noreferrer')
    } catch {
      tab?.close()
      setError('The artifact could not be opened. Try again.')
    }
  }
  async function showPreview() {
    if (!view) return
    setError('')
    const failed = () => setError('The preview could not be loaded. Try again.')
    if (view.mediaType === 'text/html') return fresh().then(setPreview, failed)
    await clientApi<{ mediaType: string; text: string; truncated: boolean }>(`assets/${block.assetId}/text`).then(
      (found) => {
        const shown = textArtifactBlock(found.mediaType, found.text)
        if (shown) setText({ block: shown, truncated: found.truncated })
        else failed()
      },
      failed,
    )
  }
  const previewable = Boolean(view && view.mediaType !== 'application/pdf')
  const download = (
    <a
      className="ui-button ui-button-ghost ui-button-sm"
      href={`/api/timeline/assets/${block.assetId}`}
      download
      aria-label={`Download ${block.title}`}
    >
      <Download size={14} aria-hidden="true" /> Download
    </a>
  )
  return (
    <figure className="content-artifact">
      <div className="artifact-card">
        <span className="artifact-icon" aria-hidden="true">
          <Icon size={20} />
        </span>
        <div>
          <strong>{block.title}</strong>
          <p>{block.description}</p>
          {view && (
            <small>
              {kind} · {fileSize(view.size)} · {view.filename}
            </small>
          )}
        </div>
      </div>
      <div className="artifact-actions">
        {previewable && (
          <Button size="sm" variant="outline" onClick={() => void showPreview()}>
            <Eye size={14} aria-hidden="true" />
            Preview
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => void openInTab()}>
          <ExternalLink size={14} aria-hidden="true" />
          Open
        </Button>
        {download}
      </div>
      <p className="field-help" role="status">
        {error}
      </p>
      {(preview || text) &&
        createPortal(
          <Dialog
            open
            onClose={() => {
              setPreview(null)
              setText(null)
            }}
            title={block.title}
            className="document-viewer"
            actions={
              <span className="document-viewer-actions">
                <Button size="sm" variant="ghost" onClick={() => void openInTab()}>
                  <ExternalLink size={14} aria-hidden="true" />
                  Open
                </Button>
                {download}
              </span>
            }
          >
            {preview ? (
              <iframe
                src={preview}
                title={`Preview: ${block.title}`}
                sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
                referrerPolicy="no-referrer"
              />
            ) : (
              text && (
                <div className="artifact-text-preview">
                  <Content block={text.block} truncate={false} />
                  {text.truncated && (
                    <p className="field-help">The preview shows the beginning of the file. Download it for the rest.</p>
                  )}
                </div>
              )
            )}
          </Dialog>,
          document.body,
        )}
    </figure>
  )
}

/** A full-screen viewer: the image as large as the screen allows, its caption, and the contribution's other images. */
function ImageViewer({ images, start, onClose }: { images: ImageBlock[]; start: string; onClose: () => void }) {
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      images.findIndex((i) => i.assetId === start),
    ),
  )
  const image = images[index] ?? images[0]
  const many = images.length > 1
  const step = (by: number) => setIndex((i) => (i + by + images.length) % images.length)
  useEffect(() => {
    if (images.length < 2) return
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      setIndex((i) => (i + (e.key === 'ArrowRight' ? 1 : -1) + images.length) % images.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [images.length])
  // Rendered at the page root: a post's own image and layout rules must not size the viewer.
  return createPortal(
    <Dialog
      open
      onClose={onClose}
      title={many ? `Image ${index + 1} of ${images.length}` : 'Image'}
      className="media-viewer"
      actions={
        <a
          className="ui-button ui-button-ghost ui-button-sm"
          href={`/api/timeline/assets/${image.assetId}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={14} aria-hidden="true" /> Original
        </a>
      }
    >
      <figure className="media-viewer-stage">
        {many && (
          <Button variant="ghost" size="icon" aria-label="Previous image" onClick={() => step(-1)}>
            <ChevronLeft size={22} aria-hidden="true" />
          </Button>
        )}
        <Image
          key={image.assetId}
          src={`/api/timeline/assets/${image.assetId}`}
          alt={image.alt}
          width={1600}
          height={1200}
          unoptimized
        />
        {many && (
          <Button variant="ghost" size="icon" aria-label="Next image" onClick={() => step(1)}>
            <ChevronRight size={22} aria-hidden="true" />
          </Button>
        )}
        {image.caption && <figcaption>{image.caption}</figcaption>}
      </figure>
    </Dialog>,
    document.body,
  )
}
