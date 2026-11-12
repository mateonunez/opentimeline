'use client'
import type { ContentBlock, Person } from '@opentimeline/events'
import {
  Bold,
  ChartNoAxesCombined,
  FileSearch,
  FileText,
  Film,
  Link2,
  List,
  Pencil,
  Play,
  Table2,
  Type,
  X,
} from 'lucide-react'
import Image from 'next/image'
import type { Dispatch, SetStateAction } from 'react'
import { Button } from '@/components/ui/button'
import {
  attachmentTitle,
  type ComposeTool,
  contributorDescription,
  emptyTools,
  type ToolDrafts,
} from '@/lib/compose-tools'
import { routes } from '@/lib/routes'
import { PersonAvatar } from './person-avatar'
import { ActionMenu } from './ui/action-menu'

type Mode = 'text' | 'markdown' | 'prompt' | 'code'

/** Stories that already carry the shared link, offered before posting it again. */
export function ComposerRelated({
  related,
  replyThere,
  setRelated,
  draftConflict,
}: {
  related: { id: string; title: string }[]
  replyThere: (id: string) => void
  setRelated: Dispatch<SetStateAction<{ id: string; title: string }[]>>
  draftConflict: string
}) {
  return (
    <div className="compose-related" role="note">
      <p>This link is already on Timeline:</p>
      <ul>
        {related.map((story) => (
          <li key={story.id}>
            <a href={routes.event(story.id)} target="_blank" rel="noreferrer">
              {story.title}
            </a>
            <Button size="sm" variant="ghost" onClick={() => replyThere(story.id)}>
              {draftConflict === story.id ? 'Continue existing draft' : 'Reply there'}
            </Button>
          </li>
        ))}
      </ul>
      <Button size="sm" variant="ghost" aria-label="Dismiss" onClick={() => setRelated([])}>
        <X size={14} aria-hidden="true" />
      </Button>
    </div>
  )
}

export function ComposerRecipients({
  mentions,
  people,
  setMentions,
}: {
  mentions: string[]
  people: Person[]
  setMentions: Dispatch<SetStateAction<string[]>>
}) {
  return (
    <section className="mention-recipients" aria-label="People to notify">
      <span>Notifying</span>
      {mentions.map((id) => {
        const person = people.find((p) => p.id === id)
        return (
          <button
            key={id}
            type="button"
            title={person ? contributorDescription(person) : undefined}
            onClick={() => setMentions((old) => old.filter((value) => value !== id))}
          >
            {person && <PersonAvatar person={person} />}
            <span className="mention-recipient-name">
              {person?.name ?? 'Unavailable contributor'}
              {person?.agent ? (
                <small>
                  {person.agent.instance} · {person.agent.responsible.name}
                </small>
              ) : person?.username ? (
                <small>@{person.username}</small>
              ) : null}
            </span>
            <X size={12} aria-hidden="true" />
            <span className="visually-hidden">Remove notification</span>
          </button>
        )
      })}
    </section>
  )
}

export function ComposerFormatting({
  mode,
  setMode,
  formatSelection,
}: {
  mode: Mode
  setMode: Dispatch<SetStateAction<Mode>>
  formatSelection: (kind: 'bold' | 'list' | 'link') => void
}) {
  return (
    <div className="compose-formatting">
      <ActionMenu label="Content format" icon={<Type size={18} aria-hidden="true" />}>
        {(close) => (
          <>
            {(['markdown', 'text', 'prompt', 'code'] as const).map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={mode === value}
                onClick={() => {
                  setMode(value)
                  close()
                }}
              >
                {value === 'text'
                  ? 'Plain text'
                  : value === 'markdown'
                    ? 'Markdown'
                    : value === 'prompt'
                      ? 'Prompt'
                      : 'Code'}
              </button>
            ))}
          </>
        )}
      </ActionMenu>
      {mode === 'markdown' && (
        <>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Bold selected text"
            title="Bold"
            onClick={() => formatSelection('bold')}
          >
            <Bold size={16} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Turn selection into a list"
            title="List"
            onClick={() => formatSelection('list')}
          >
            <List size={16} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Link selected text"
            title="Link"
            onClick={() => formatSelection('link')}
          >
            <Link2 size={16} aria-hidden="true" />
          </Button>
        </>
      )}
      <span>
        {mode === 'markdown'
          ? 'Markdown supported'
          : mode === 'text'
            ? 'Plain text'
            : mode === 'prompt'
              ? 'Prompt · shared, never executed'
              : 'Code · shared, never executed'}
      </span>
    </div>
  )
}

export function ComposerAttachments({
  blocks,
  editAttachment,
  setBlocks,
}: {
  blocks: ContentBlock[]
  editAttachment: (block: ContentBlock, index: number) => void
  setBlocks: Dispatch<SetStateAction<ContentBlock[]>>
}) {
  return (
    <ol className="compose-attachments" aria-label="Attachments">
      {blocks.map((block, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: ordered attachment summaries have no local component state
        <li key={`${block.type}-${i}`}>
          <button type="button" className="compose-attachment-edit" onClick={() => editAttachment(block, i)}>
            {block.type === 'image' ? (
              <Image
                className="compose-thumb"
                src={`/api/timeline/assets/${block.assetId}`}
                alt=""
                width={40}
                height={40}
                unoptimized
              />
            ) : block.type === 'chart' ? (
              <ChartNoAxesCombined size={20} aria-hidden="true" />
            ) : block.type === 'table' ? (
              <Table2 size={20} aria-hidden="true" />
            ) : block.type === 'evidence' ? (
              <FileSearch size={20} aria-hidden="true" />
            ) : block.type === 'video' && block.posterAssetId ? (
              <Image
                className="compose-thumb"
                src={`/api/timeline/assets/${block.posterAssetId}`}
                alt=""
                width={40}
                height={40}
                unoptimized
              />
            ) : block.type === 'video' ? (
              <Film size={20} aria-hidden="true" />
            ) : block.type === 'artifact' ? (
              <FileText size={20} aria-hidden="true" />
            ) : block.type === 'embed' ? (
              <Play size={20} aria-hidden="true" />
            ) : (
              <Link2 size={20} aria-hidden="true" />
            )}
            <span>
              <strong>{attachmentTitle(block)}</strong>
              <small>
                {(block.type === 'image' && !block.alt.trim()) ||
                ((block.type === 'video' || block.type === 'artifact') && !block.description.trim())
                  ? 'Description required'
                  : block.type === 'artifact'
                    ? 'Artifact · Description added'
                    : block.type === 'video'
                      ? `Video${block.chapters ? ` · ${block.chapters.length} chapters` : ''} · Description added`
                      : block.type === 'chart'
                        ? `${block.labels.length} labels · ${block.series.length} series`
                        : block.type === 'evidence'
                          ? `Captured source · ${block.source.label}`
                          : block.type === 'table'
                            ? `${block.rows.length} rows · ${block.columns.length} columns`
                            : block.type === 'image'
                              ? 'Image · Description added'
                              : block.type === 'embed'
                                ? 'Video · Click to load'
                                : block.type === 'link'
                                  ? 'Source link'
                                  : 'Text attachment'}
              </small>
            </span>
            <Pencil size={14} aria-hidden="true" />
          </button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Remove attachment ${i + 1}`}
            onClick={() => setBlocks((current) => current.filter((_, n) => n !== i))}
          >
            <X size={16} aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ol>
  )
}

/** An attachment draft left without attaching it: continue it or discard it. */
export function PendingToolNotice({
  pendingTool,
  confirmToolDiscard,
  setConfirmToolDiscard,
  setTools,
  setPendingTool,
  setEditIndex,
  setPanel,
}: {
  pendingTool: ComposeTool
  confirmToolDiscard: boolean
  setConfirmToolDiscard: (value: boolean) => void
  setTools: Dispatch<SetStateAction<ToolDrafts>>
  setPendingTool: (tool: ComposeTool | null) => void
  setEditIndex: (index: number | null) => void
  setPanel: (panel: ComposeTool) => void
}) {
  return (
    <div className="compose-pending" role="status">
      <span>
        {pendingTool === 'embed'
          ? 'Video'
          : pendingTool === 'evidence'
            ? 'Evidence'
            : pendingTool.charAt(0).toUpperCase() + pendingTool.slice(1)}{' '}
        draft not attached
      </span>
      {confirmToolDiscard ? (
        <>
          <Button variant="ghost" size="sm" onClick={() => setConfirmToolDiscard(false)}>
            Keep
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              setTools((t) => ({ ...t, [pendingTool]: emptyTools()[pendingTool] }))
              setPendingTool(null)
              setEditIndex(null)
              setConfirmToolDiscard(false)
            }}
          >
            Discard
          </Button>
        </>
      ) : (
        <>
          <Button variant="ghost" size="sm" onClick={() => setPanel(pendingTool)}>
            Continue
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirmToolDiscard(true)}>
            Discard…
          </Button>
        </>
      )}
    </div>
  )
}
