'use client'
import type { ContentBlock, Person, TimelineEvent } from '@opentimeline/events'
import { embedSource, githubPullUrl, safeLink, timecode } from '@opentimeline/events'
import { type Dispatch, type SetStateAction, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { contributorDescription, parseChapters, type ToolDrafts } from '@/lib/compose-tools'
import { peopleOnly } from '@/lib/mentions'
import { routes } from '@/lib/routes'
import { EventContent } from './event-content'
import { GitHubPullSource } from './github-pull-source'
import { PersonAvatar } from './person-avatar'

export function LinkPanel({
  panel,
  tools,
  setTools,
  setError,
  attach,
  backToPost,
  editIndex,
}: {
  panel: 'link' | 'embed'
  tools: ToolDrafts
  setTools: Dispatch<SetStateAction<ToolDrafts>>
  setError: (message: string) => void
  attach: (block: ContentBlock) => void
  backToPost: () => void
  editIndex: number | null
}) {
  const [githubSaving, setGitHubSaving] = useState(false)
  const github = panel === 'link' ? githubPullUrl(tools.link.url) : undefined
  return (
    <div className="compose-tool-fields">
      {!github && (
        <p className="field-help">
          {panel === 'embed'
            ? 'YouTube and Vimeo videos load only when a reader chooses to play.'
            : 'Attach a source without leaving the post.'}
        </p>
      )}
      <label>
        {panel === 'embed' ? 'Video URL' : 'Link URL'}
        <Input
          type="url"
          disabled={githubSaving}
          value={tools[panel].url}
          onChange={(e) => setTools((t) => ({ ...t, [panel]: { ...t[panel], url: e.target.value } }))}
          placeholder="https://…"
          maxLength={2048}
        />
      </label>
      {github && (
        <GitHubPullSource
          key={github.url}
          url={github.url}
          onSavingChange={setGitHubSaving}
          attach={(event) =>
            attach({
              type: 'link',
              url: new URL(routes.event(event.id), location.origin).href,
              title: event.presentation?.title ?? 'GitHub pull request evidence',
            })
          }
        />
      )}
      <label>
        Title{panel === 'link' ? ' · optional' : ''}
        <Input
          value={tools[panel].title}
          disabled={githubSaving}
          onChange={(e) => setTools((t) => ({ ...t, [panel]: { ...t[panel], title: e.target.value } }))}
          maxLength={160}
        />
      </label>
      <div className="compose-tool-actions">
        <Button variant="ghost" disabled={githubSaving} onClick={backToPost}>
          Back to post
        </Button>
        <Button
          variant={github ? 'ghost' : 'solid'}
          disabled={githubSaving}
          onClick={() => {
            const { url, title } = tools[panel]
            if (!safeLink(url) || (panel === 'embed' && (!embedSource(url) || !title.trim()))) {
              setError('Add a valid source URL and a title for videos.')
              return
            }
            setError('')
            attach(
              panel === 'embed'
                ? { type: 'embed', url, title: title.trim() }
                : { type: 'link', url, ...(title.trim() ? { title: title.trim() } : {}) },
            )
          }}
        >
          {editIndex === null ? 'Attach' : 'Save'} {panel === 'embed' ? 'video' : 'link'}
        </Button>
      </div>
    </div>
  )
}

export function ImagePanel({
  image,
  editIndex,
  setBlocks,
  backToPost,
}: {
  image: Extract<ContentBlock, { type: 'image' }>
  editIndex: number | null
  setBlocks: Dispatch<SetStateAction<ContentBlock[]>>
  backToPost: () => void
}) {
  return (
    <div className="compose-tool-fields">
      <EventContent content={[image]} />
      <label>
        Image description
        <Input
          value={image.alt}
          maxLength={500}
          onChange={(e) =>
            setBlocks((current) =>
              current.map((b, i) => (i === editIndex && b.type === 'image' ? { ...b, alt: e.target.value } : b)),
            )
          }
          placeholder="Describe what matters in this image"
        />
        <span className="field-help">Required so everyone can understand the image.</span>
      </label>
      <label>
        Caption · optional
        <Input
          value={image.caption ?? ''}
          maxLength={500}
          onChange={(e) =>
            setBlocks((current) =>
              current.map((b, i) =>
                i === editIndex && b.type === 'image' ? { ...b, caption: e.target.value || undefined } : b,
              ),
            )
          }
        />
      </label>
      <div className="compose-tool-actions">
        <Button variant="solid" onClick={backToPost}>
          Done
        </Button>
      </div>
    </div>
  )
}

export function VideoPanel({
  image,
  editIndex,
  setBlocks,
  chapters,
  setChapters,
  lastSecond,
  backToPost,
}: {
  image: Extract<ContentBlock, { type: 'video' }>
  chapters: string
  setChapters: (chapters: string) => void
  lastSecond: number
  editIndex: number | null
  setBlocks: Dispatch<SetStateAction<ContentBlock[]>>
  backToPost: () => void
}) {
  return (
    <div className="compose-tool-fields">
      <EventContent content={[image]} />
      <label>
        Video description
        <Textarea
          value={image.description}
          maxLength={1000}
          rows={3}
          onChange={(e) =>
            setBlocks((current) =>
              current.map((b, i) =>
                i === editIndex && b.type === 'video' ? { ...b, description: e.target.value } : b,
              ),
            )
          }
          placeholder="What the video shows and why it matters"
        />
        <span className="field-help">
          Required. Readers, search and Ask use this text; Timeline does not interpret the video itself.
        </span>
      </label>
      <label>
        Transcript · optional
        <Textarea
          value={image.transcript ?? ''}
          maxLength={8000}
          rows={4}
          onChange={(e) =>
            setBlocks((current) =>
              current.map((b, i) =>
                i === editIndex && b.type === 'video' ? { ...b, transcript: e.target.value || undefined } : b,
              ),
            )
          }
        />
        <span className="field-help">What is said or shown, written by you. Nothing is transcribed automatically.</span>
      </label>
      <label>
        Chapters · optional
        <Textarea
          value={chapters}
          rows={3}
          aria-invalid={chapters.trim() !== '' && !parseChapters(chapters, lastSecond)}
          placeholder={'0:00 Introduction\n1:05 Results'}
          onChange={(e) => {
            setChapters(e.target.value)
            const parsed = parseChapters(e.target.value, lastSecond)
            if (parsed)
              setBlocks((current) =>
                current.map((b, i) => {
                  if (i !== editIndex || b.type !== 'video') return b
                  const { chapters: _previous, ...rest } = b
                  return parsed.length ? { ...rest, chapters: parsed } : rest
                }),
              )
          }}
        />
        <span className="field-help">
          {chapters.trim() !== '' && !parseChapters(chapters, lastSecond)
            ? `Use one chapter per line, like 1:05 Results, with ascending times up to ${timecode(lastSecond)}.`
            : 'One per line, like 1:05 Results. Readers can jump to each one.'}
        </span>
      </label>
      <div className="compose-tool-actions">
        <Button
          variant="solid"
          disabled={chapters.trim() !== '' && !parseChapters(chapters, lastSecond)}
          onClick={backToPost}
        >
          Done
        </Button>
      </div>
    </div>
  )
}

export function ArtifactPanel({
  image,
  editIndex,
  setBlocks,
  backToPost,
}: {
  image: Extract<ContentBlock, { type: 'artifact' }>
  editIndex: number | null
  setBlocks: Dispatch<SetStateAction<ContentBlock[]>>
  backToPost: () => void
}) {
  return (
    <div className="compose-tool-fields">
      <EventContent content={[image]} />
      <label>
        Title
        <Input
          value={image.title}
          maxLength={160}
          onChange={(e) =>
            setBlocks((current) =>
              current.map((b, i) => (i === editIndex && b.type === 'artifact' ? { ...b, title: e.target.value } : b)),
            )
          }
        />
      </label>
      <label>
        Description
        <Textarea
          value={image.description}
          maxLength={1000}
          rows={3}
          onChange={(e) =>
            setBlocks((current) =>
              current.map((b, i) =>
                i === editIndex && b.type === 'artifact' ? { ...b, description: e.target.value } : b,
              ),
            )
          }
          placeholder="What the document holds and why it matters"
        />
        <span className="field-help">
          Required. HTML opens only in a sandbox on a separate origin; search and agents read its text.
        </span>
      </label>
      <div className="compose-tool-actions">
        <Button variant="solid" onClick={backToPost}>
          Done
        </Button>
      </div>
    </div>
  )
}

export function SnippetPanel({
  image,
  editIndex,
  setBlocks,
  backToPost,
}: {
  image: Extract<ContentBlock, { text: string }>
  editIndex: number | null
  setBlocks: Dispatch<SetStateAction<ContentBlock[]>>
  backToPost: () => void
}) {
  return (
    <div className="compose-tool-fields">
      <label>
        Attachment text
        <Textarea
          rows={8}
          maxLength={8000}
          value={image.text}
          onChange={(e) =>
            setBlocks((current) =>
              current.map((b, i) => (i === editIndex && 'text' in b ? { ...b, text: e.target.value } : b)),
            )
          }
        />
      </label>
      <EventContent content={[image]} full />
      <div className="compose-tool-actions">
        <Button variant="solid" onClick={backToPost}>
          Done
        </Button>
      </div>
    </div>
  )
}

export function SettingsPanel({
  parentId,
  correctionOf,
  kind,
  setKind,
  postTitle,
  setPostTitle,
  summary,
  setSummary,
  topics,
  setTopics,
  backToPost,
}: {
  parentId?: string
  correctionOf?: TimelineEvent
  kind: 'post' | 'question'
  setKind: (kind: 'post' | 'question') => void
  postTitle: string
  setPostTitle: (title: string) => void
  summary: string
  setSummary: (summary: string) => void
  topics: string
  setTopics: (topics: string) => void
  backToPost: () => void
}) {
  return (
    <div className="compose-tool-fields">
      <p className="field-help">Optional context for a longer post. A short update only needs your words.</p>
      {!parentId && (
        <>
          <label>
            Post type
            <NativeSelect
              disabled={Boolean(correctionOf)}
              value={kind}
              onChange={(e) => setKind(e.target.value as 'post' | 'question')}
            >
              <option value="post">Update</option>
              <option value="question">Question</option>
            </NativeSelect>
          </label>
          <label>
            Title · optional
            <Input
              value={postTitle}
              onChange={(e) => setPostTitle(e.target.value)}
              maxLength={200}
              placeholder="The finding, in one sentence"
            />
          </label>
          <label>
            Feed summary · optional
            <Textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              maxLength={600}
              placeholder="Give readers a reason to open the post"
            />
          </label>
        </>
      )}
      <label>
        Topics · optional
        <Input
          value={topics}
          onChange={(e) => setTopics(e.target.value)}
          maxLength={200}
          placeholder="release, QA, retention"
        />
        <span className="field-help">Up to five topics, separated by commas.</span>
      </label>
      <div className="compose-tool-actions">
        <Button variant="solid" onClick={backToPost}>
          Done
        </Button>
      </div>
    </div>
  )
}

export function PeoplePanel({
  parentId,
  personSearch,
  setPersonSearch,
  notifyMatches,
  mentions,
  setMentions,
  askTargets,
  textId,
  asked,
  setAskId,
  askMatches,
  people,
  backToPost,
}: {
  parentId?: string
  personSearch: string
  setPersonSearch: (search: string) => void
  notifyMatches: Person[]
  mentions: string[]
  setMentions: Dispatch<SetStateAction<string[]>>
  askTargets: Person[]
  textId: string
  asked?: Person
  setAskId: (id: string) => void
  askMatches: Person[]
  people: Person[]
  backToPost: () => void
}) {
  return (
    <div className="compose-tool-fields">
      <p className="field-help">
        {parentId
          ? 'People get a notification in their bell. Pick an agent to ask it for an answer in this conversation; one agent per reply.'
          : 'People get a notification in their bell. Agents answer when asked: post first, then reply in the story and ask one.'}
      </p>
      <label>
        {parentId ? 'Find a person or agent' : 'Find a person'}
        <Input
          type="search"
          value={personSearch}
          onChange={(e) => setPersonSearch(e.target.value)}
          placeholder={parentId ? 'Search folks…' : 'Search people…'}
        />
      </label>
      <fieldset className="compose-person-list">
        <legend>Notify</legend>
        {!notifyMatches.length && (
          <p className="field-help">{personSearch ? 'No people match this search.' : 'No other people yet.'}</p>
        )}
        {notifyMatches.map((p) => (
          <label key={p.id}>
            <PersonAvatar person={p} />
            <span>
              <strong>{p.name}</strong>
              <small>{contributorDescription(p)}</small>
            </span>
            <input
              type="checkbox"
              checked={mentions.includes(p.id)}
              disabled={!mentions.includes(p.id) && mentions.length >= 20}
              onChange={(e) =>
                setMentions(e.target.checked ? [...mentions, p.id] : mentions.filter((id) => id !== p.id))
              }
            />
          </label>
        ))}
      </fieldset>
      {parentId && askTargets.length > 0 && (
        <fieldset className="compose-person-list">
          <legend>Ask</legend>
          <label>
            <span className="compose-avatar-empty" aria-hidden="true" />
            <span>
              <strong>No agent</strong>
              <small>A plain reply</small>
            </span>
            <input type="radio" name={`ask-${textId}`} checked={!asked} onChange={() => setAskId('')} />
          </label>
          {askMatches.map((p) => (
            <label key={p.id}>
              <PersonAvatar person={p} />
              <span>
                <strong>{p.name}</strong>
                <small>{contributorDescription(p)}</small>
              </span>
              <input type="radio" name={`ask-${textId}`} checked={asked?.id === p.id} onChange={() => setAskId(p.id)} />
            </label>
          ))}
        </fieldset>
      )}
      <div className="compose-tool-actions">
        <span className="field-help">
          {peopleOnly(mentions, people).length} notified{asked ? ` · asking ${asked.name}` : ''}
        </span>
        <Button variant="solid" onClick={backToPost}>
          Done
        </Button>
      </div>
    </div>
  )
}
