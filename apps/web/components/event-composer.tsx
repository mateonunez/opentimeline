'use client'
import type { Asset, ContentBlock, Leak, Person, Publish, Space, TimelineEvent } from '@opentimeline/events'
import {
  artifactLimits,
  findLeaks,
  githubPullUrl,
  publicationLength,
  publicationTexts,
  videoLimits,
} from '@opentimeline/events'
import { ArrowLeft, AtSign, Eye, LockKeyhole, Pencil, SlidersHorizontal } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { quoteMarkdown } from '@/lib/ask-basket'
import { agentAvailability } from '@/lib/ask-target'
import { ClientApiError, clientApi } from '@/lib/client-api'
import {
  type ComposeTool,
  chapterText,
  chartDraft,
  contributorDescription,
  emptyTools,
  evidenceDraft,
  markdownSelection,
  restoreTools,
  tableDraft,
} from '@/lib/compose-tools'
import {
  composerPublicationIssue,
  hasComposerDraft,
  moveComposerDraft,
  restoreAskSources,
  restoreBlocks,
  restorePublicationIntent,
} from '@/lib/composer-draft'
import { peopleOnly } from '@/lib/mentions'
import { pastedBlock } from '@/lib/quick-capture'
import { routes } from '@/lib/routes'
import { capturePoster } from '@/lib/video-poster'
import { ChartEditor } from './chart-editor'
import {
  ComposerAsk,
  ComposerAskNote,
  ComposerDraftActions,
  ComposerInsertMenu,
  ComposerLauncher,
  ComposerPublish,
} from './event-composer-footer'
import {
  ArtifactPanel,
  ImagePanel,
  LinkPanel,
  PeoplePanel,
  SettingsPanel,
  SnippetPanel,
  VideoPanel,
} from './event-composer-panels'
import {
  ComposerAttachments,
  ComposerFormatting,
  ComposerRecipients,
  ComposerRelated,
  PendingToolNotice,
} from './event-composer-writing'
import { EventContent } from './event-content'
import { EvidenceEditor } from './evidence-editor'
import { MentionTextarea } from './mention-textarea'
import { PersonAvatar } from './person-avatar'
import { TableEditor } from './table-editor'
import { Dialog } from './ui/dialog'

export function EventComposer({
  organization,
  actorId,
  actorName,
  actorKind = 'human',
  parentId,
  people = [],
  spaces = [],
  defaultSpace,
  askTargets = [],
  defaultAskId,
  replyToSession = false,
  correctionOf,
  onPublished,
}: {
  organization: { id: string; name: string }
  actorId: string
  actorName?: string
  actorKind?: Person['kind']
  parentId?: string
  people?: Person[]
  /** Live spaces a new story can start in (ADR 0073); empty hides the picker. */
  spaces?: Space[]
  /** The space page's slug: its stories start there unless the writer picks another. */
  defaultSpace?: string
  /** Agents the member may ask; empty hides the Ask toggle. */
  askTargets?: Person[]
  defaultAskId?: string
  replyToSession?: boolean
  correctionOf?: TimelineEvent
  onPublished: (event: TimelineEvent) => void
}) {
  const textId = useId()
  // Stories that already carry the shared link (from /share), and the extension holding a screenshot (ADR 0063).
  const [related, setRelated] = useState<{ id: string; title: string }[]>([]),
    [draftConflict, setDraftConflict] = useState(''),
    captureFrom = useRef(''),
    leaving = useRef(false)
  const [postTitle, setPostTitle] = useState(''),
    [summary, setSummary] = useState(''),
    [mentions, setMentions] = useState<string[]>([]),
    [reason, setReason] = useState(''),
    [askId, setAskId] = useState(defaultAskId ?? ''),
    [askJob, setAskJob] = useState(''),
    [askSources, setAskSources] = useState<string[]>([]),
    [invalidSources, setInvalidSources] = useState(false)
  const [text, setText] = useState(''),
    [kind, setKind] = useState<'post' | 'question'>('post'),
    [blocks, setBlocks] = useState<ContentBlock[]>([]),
    [topics, setTopics] = useState(''),
    [space, setSpace] = useState(defaultSpace ?? '')
  const [mode, setMode] = useState<'text' | 'markdown' | 'prompt' | 'code'>('markdown'),
    [panel, setPanel] = useState<
      ComposeTool | 'settings' | 'people' | 'image' | 'video' | 'artifact' | 'snippet' | null
    >(null),
    [tools, setTools] = useState(emptyTools),
    [pendingTool, setPendingTool] = useState<ComposeTool | null>(null),
    [confirmToolDiscard, setConfirmToolDiscard] = useState(false),
    [editIndex, setEditIndex] = useState<number | null>(null),
    [personSearch, setPersonSearch] = useState(''),
    [confirmDiscard, setConfirmDiscard] = useState(false),
    [leaks, setLeaks] = useState<Leak[]>([]),
    [uncertain, setUncertain] = useState(false)
  const [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [chapters, setChapters] = useState(''),
    [durations, setDurations] = useState<Record<string, number>>({}),
    [error, setError] = useState(''),
    [preview, setPreview] = useState(false),
    [ready, setReady] = useState(false),
    [draftSaved, setDraftSaved] = useState(false),
    [restoreFailed, setRestoreFailed] = useState(false),
    [expanded, setExpanded] = useState(false)
  const intent = useRef<string | null>(null),
    lastPayload = useRef(''),
    // Leak guard (ADR 0034): the exact payload a person chose to publish despite a warning, and the one being shown.
    leaksAccepted = useRef(''),
    leaksShown = useRef(''),
    fileRef = useRef<HTMLInputElement>(null),
    videoRef = useRef<HTMLInputElement>(null),
    artifactRef = useRef<HTMLInputElement>(null),
    textRef = useRef<HTMLTextAreaElement>(null),
    reasonRef = useRef<HTMLInputElement>(null),
    editorRef = useRef<HTMLElement>(null)
  const key = `timeline:draft:${organization.id}:${actorId}:${correctionOf ? `correction-${correctionOf.id}` : (parentId ?? (defaultSpace ? `space-${defaultSpace}` : 'home'))}`
  const asked = parentId ? askTargets.find((p) => p.id === askId) : undefined,
    suggested = askTargets.find((p) => p.id === defaultAskId),
    askJobs = asked?.askJobs?.filter((j) => j.enabled) ?? [],
    askedJob = askJobs.find((j) => j.name === askJob)
  const hasDraft = hasComposerDraft({
    text,
    blocks,
    postTitle,
    summary,
    topics,
    reason,
    mentions,
    askSources,
    invalidSources,
    restoreFailed,
    tools,
    uncertain,
  })
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(key)
      if (!saved && correctionOf) {
        const first = correctionOf.content[0]
        setText(first && ['text', 'prompt', 'code'].includes(first.type) && 'text' in first ? first.text : '')
        setMode(
          first?.type === 'text' && first.format === 'markdown'
            ? 'markdown'
            : first && ['text', 'prompt', 'code'].includes(first.type)
              ? (first.type as 'text' | 'prompt' | 'code')
              : 'text',
        )
        setBlocks(
          first && ['text', 'prompt', 'code'].includes(first.type) && 'text' in first
            ? correctionOf.content.slice(1)
            : correctionOf.content,
        )
        setKind(correctionOf.kind === 'question' ? 'question' : 'post')
        setPostTitle(correctionOf.presentation?.title ?? '')
        setSummary(correctionOf.presentation?.summary ?? '')
        setTopics(correctionOf.topics.join(', '))
      }
      if (saved) {
        const draft = JSON.parse(saved)
        if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw new Error('Invalid saved draft')
        setText(typeof draft.text === 'string' ? draft.text.slice(0, 8000) : '')
        setBlocks(restoreBlocks(draft.blocks))
        setTools(restoreTools(draft.tools))
        if (Object.keys(emptyTools()).includes(draft.pendingTool)) setPendingTool(draft.pendingTool)
        const restoredBlocks = restoreBlocks(draft.blocks)
        const restoredPanel = [
          'chart',
          'table',
          'evidence',
          'link',
          'embed',
          'image',
          'video',
          'artifact',
          'settings',
          'people',
          'snippet',
        ].includes(draft.panel)
          ? (draft.panel as Exclude<typeof panel, null>)
          : null
        const index =
          Number.isInteger(draft.editIndex) &&
          draft.editIndex >= 0 &&
          draft.editIndex < restoredBlocks.length &&
          restoredBlocks.length === draft.blocks?.length
            ? (draft.editIndex as number)
            : null
        if (!['image', 'video', 'artifact'].includes(restoredPanel ?? '') || index !== null) setPanel(restoredPanel)
        setEditIndex(index)
        const restoredVideo = index === null ? null : restoredBlocks[index]
        if (restoredVideo?.type === 'video') setChapters(chapterText(restoredVideo.chapters))

        setUncertain(Boolean(draft.intent && draft.lastPayload))
        setPostTitle(typeof draft.postTitle === 'string' ? draft.postTitle.slice(0, 200) : '')
        setSummary(typeof draft.summary === 'string' ? draft.summary.slice(0, 600) : '')
        setReason(typeof draft.reason === 'string' ? draft.reason.slice(0, 500) : '')
        setMentions(
          Array.isArray(draft.mentions)
            ? draft.mentions.filter((v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)).slice(0, 20)
            : [],
        )
        if (draft.intent && draft.lastPayload) {
          const prepared = restorePublicationIntent(draft, parentId, correctionOf?.id)
          if (prepared) {
            intent.current = prepared.id
            lastPayload.current = JSON.stringify(prepared.payload)
            setAskSources(prepared.payload.ask?.sourceEventIds ?? [])
            setInvalidSources(false)
          } else
            setError(
              'The saved publication receipt could not be verified. Keep the draft and check the conversation before retrying.',
            )
        }
        const restoredSources = restoreAskSources(
          draft.intent && draft.lastPayload
            ? restorePublicationIntent(draft, parentId, correctionOf?.id)?.payload.ask?.sourceEventIds
            : draft.askSources,
        )
        if (restoredSources) setAskSources(restoredSources)
        else {
          setInvalidSources(true)
          setError(
            'Saved additional sources could not be verified. Review the story and remove those saved choices before sending.',
          )
        }
        if (typeof draft.askId === 'string') setAskId(draft.askId)
        if (typeof draft.askJob === 'string') setAskJob(draft.askJob)
        setKind(draft.kind === 'question' ? 'question' : 'post')
        setTopics(typeof draft.topics === 'string' ? draft.topics : '')
        // A space archived since the draft was saved is refused at publication with its own message.
        if (typeof draft.space === 'string' && /^[a-z0-9-]{0,48}$/.test(draft.space)) setSpace(draft.space)
        if (!parentId && Array.isArray(draft.related))
          setRelated(
            draft.related
              .filter(
                (r: unknown): r is { id: string; title: string } =>
                  typeof (r as { id?: unknown })?.id === 'string' &&
                  /^[0-9a-f-]{36}$/.test((r as { id: string }).id) &&
                  typeof (r as { title?: unknown }).title === 'string',
              )
              .slice(0, 3),
          )
        if (!parentId && typeof draft.capture === 'string' && /^[a-p]{32}$/.test(draft.capture))
          captureFrom.current = draft.capture
        setMode(['text', 'markdown', 'prompt', 'code'].includes(draft.mode) ? draft.mode : 'markdown')
      }
    } catch {
      setRestoreFailed(true)
      setDraftSaved(false)
      setError(
        'This saved draft could not be restored. It has not been overwritten. Discard it only when you are ready to start again.',
      )
    }
    setReady(true)
    if (!parentId && !correctionOf && window.location.hash === '#compose-home') setExpanded(true)
    // Quote in reply from another page (Ask anywhere) lands here with the quote in this draft.
    if (parentId && window.location.hash === '#page-reply-composer')
      requestAnimationFrame(() => textRef.current?.focus())
  }, [key, correctionOf, parentId])
  useEffect(() => {
    if (!ready || invalidSources || restoreFailed) return
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({
          text,
          kind,
          topics,
          space,
          mode,
          blocks,
          postTitle,
          summary,
          mentions,
          reason,
          askId,
          askJob,
          askSources,
          tools,
          pendingTool,
          panel,
          editIndex,
          uncertain,
          related,
          intent: intent.current,
          lastPayload: lastPayload.current,
        }),
      )
      setDraftSaved(true)
    } catch {
      setDraftSaved(false)
    }
  }, [
    key,
    text,
    kind,
    topics,
    space,
    mode,
    blocks,
    postTitle,
    summary,
    mentions,
    reason,
    askId,
    askJob,
    askSources,
    invalidSources,
    restoreFailed,
    ready,
    tools,
    uncertain,
    panel,
    editIndex,
    pendingTool,
    related,
  ])
  // A screenshot from the extension: this signed-in page collects it once and uploads it like any attached image.
  // biome-ignore lint/correctness/useExhaustiveDependencies: one-shot when the draft is ready; upload sees that render's blocks
  useEffect(() => {
    const from = captureFrom.current
    if (!ready || !from) return
    captureFrom.current = ''
    const runtime = (
      globalThis as {
        chrome?: {
          runtime?: {
            sendMessage?: (
              id: string,
              message: unknown,
              reply: (response?: { image?: string; title?: string }) => void,
            ) => void
          }
        }
      }
    ).chrome?.runtime
    if (!runtime?.sendMessage) {
      setError('The screenshot stayed in the extension: open this draft in Chrome on this computer to attach it.')
      return
    }
    runtime.sendMessage(from, { type: 'timeline:capture' }, async (reply?: { image?: string; title?: string }) => {
      if (!reply?.image?.startsWith('data:image/')) {
        setError('The screenshot was no longer available. Take it again from the extension.')
        return
      }
      const picture = await (await fetch(reply.image)).blob()
      const files = new DataTransfer()
      files.items.add(new File([picture], 'screenshot.jpg', { type: picture.type }))
      // A starting description the reader can refine before posting.
      void upload(files.files, `Screenshot of ${reply.title?.trim().slice(0, 400) || 'a web page'}`)
    })
  }, [ready])
  /** Moves this draft to the reply composer of a story that already has the link, and opens it there. */
  function replyThere(id: string) {
    if (uploading) {
      setError('Wait for your attachments to finish uploading before opening that story.')
      return
    }
    if (draftConflict === id) {
      if (!draftSaved) {
        setError('Your current draft is not saved. Keep it open and copy your writing before leaving.')
        return
      }
    } else {
      let moved: ReturnType<typeof moveComposerDraft>
      try {
        moved = moveComposerDraft(
          sessionStorage,
          key,
          `timeline:draft:${organization.id}:${actorId}:${id}`,
          // A moved share stays a plain reply and keeps its unfinished attachments and details.
          JSON.stringify({
            text,
            blocks,
            mode,
            mentions,
            postTitle,
            summary,
            topics,
            tools,
            pendingTool,
            panel,
            editIndex,
            askId: '',
          }),
        )
      } catch {
        moved = 'unavailable'
      }
      if (moved !== 'moved') {
        setDraftConflict(moved === 'occupied' ? id : '')
        setError(
          moved === 'occupied'
            ? 'That story already has a draft. Both drafts are kept. Continue its existing draft or keep writing here.'
            : 'Could not move your draft to that story. Keep this draft open and try again.',
        )
        return
      }
    }
    leaving.current = true
    location.assign(`${routes.event(id)}#page-reply-composer`)
  }
  useEffect(() => {
    if (!hasDraft) return
    const warn = (e: BeforeUnloadEvent) => {
      if (leaving.current) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasDraft])
  // Quote in reply (Ask anywhere): the page's one reply composer takes the selected text.
  useEffect(() => {
    if (!parentId || uncertain) return
    function quote(event: Event) {
      const { quote } = ((event as CustomEvent).detail ?? {}) as { quote?: unknown }
      if (typeof quote !== 'string' || event.defaultPrevented) return
      event.preventDefault()
      setText((current) => `${quoteMarkdown(quote)}\n\n${current}`.slice(0, 8000))
      setExpanded(true)
      requestAnimationFrame(() => {
        textRef.current?.scrollIntoView({ block: 'center' })
        textRef.current?.focus({ preventScroll: true })
      })
    }
    window.addEventListener('opentimeline:quote', quote)
    return () => window.removeEventListener('opentimeline:quote', quote)
  }, [parentId, uncertain])
  useEffect(() => {
    if (!expanded || parentId || !window.matchMedia('(pointer: fine)').matches) return
    requestAnimationFrame(() => {
      const field = panel
        ? editorRef.current?.querySelector<HTMLElement>(
            '.compose-tool-fields input, .compose-tool-fields textarea, .compose-tool-fields select',
          )
        : textRef.current
      field?.focus({ preventScroll: true })
    })
  }, [expanded, panel, parentId])
  const content: ContentBlock[] = [
    ...(text.trim()
      ? [
          {
            type: mode === 'markdown' ? 'text' : mode,
            text: text.trim(),
            ...(mode === 'markdown' ? { format: 'markdown' } : {}),
          } as ContentBlock,
        ]
      : []),
    ...blocks,
  ]
  const length = publicationLength({ content, parentId })
  async function upload(files: FileList | null, alt = '') {
    if (!files) return
    setError('')
    const all = Array.from(files),
      artifacts = all.filter((file) => /\.(html?|pdf|md|csv|json|txt)$/i.test(file.name)),
      videos = all.filter((file) => file.type === 'video/mp4' || /\.mp4$/i.test(file.name)),
      images = all.filter((file) => !videos.includes(file) && !artifacts.includes(file))
    if (files.length + blocks.length > 11) {
      setError('Attach up to eleven blocks alongside your text.')
      return
    }
    if (images.length + blocks.filter((b) => b.type === 'image').length > 4) {
      setError('Attach up to four images.')
      return
    }
    if (videos.length + blocks.filter((b) => b.type === 'video').length > videoLimits.perContribution) {
      setError('Attach one video per contribution.')
      return
    }
    if (artifacts.length + blocks.filter((b) => b.type === 'artifact').length > artifactLimits.perContribution) {
      setError('Attach up to four artifacts.')
      return
    }
    setUploading(true)
    try {
      for (const file of videos) {
        if (file.size > videoLimits.bytes) throw new Error('The video must be at most 50 MB.')
        // The browser decodes one early frame for the poster; the server never decodes video.
        const poster = await capturePoster(file)
        const form = new FormData()
        form.set('video', file)
        const asset = await clientApi<Asset>('assets/video', 'POST', form, AbortSignal.timeout(300000))
        const verified = asset.durationMs
        if (verified) setDurations((current) => ({ ...current, [asset.id]: verified }))
        let posterAssetId: string | undefined
        if (poster) {
          const image = new FormData()
          image.set('image', poster, 'poster.jpg')
          posterAssetId = (await clientApi<Asset>('assets', 'POST', image).catch(() => null))?.id
        }
        setBlocks((current) => [
          ...current,
          { type: 'video', assetId: asset.id, description: '', ...(posterAssetId ? { posterAssetId } : {}) },
        ])
        setEditIndex(blocks.length)
        setChapters('')
        setPanel('video')
      }
      for (const file of images) {
        if (file.size > 8 * 1024 * 1024) throw new Error('Each image must be smaller than 8 MB.')
        const form = new FormData()
        form.set('image', file)
        const asset = await clientApi<Asset>('assets', 'POST', form)
        setBlocks((current) => [...current, { type: 'image', assetId: asset.id, alt }])
      }
      for (const [i, file] of artifacts.entries()) {
        if (file.size > artifactLimits.bytes) throw new Error('Each artifact must be at most 10 MB.')
        const form = new FormData()
        form.set('artifact', file)
        const asset = await clientApi<Asset>('assets/artifact', 'POST', form, AbortSignal.timeout(120000))
        setBlocks((current) => [
          ...current,
          { type: 'artifact', assetId: asset.id, title: file.name.slice(0, 160), description: '' },
        ])
        // The first new artifact opens for its description; earlier uploads in this batch were already added.
        if (i === 0) {
          setEditIndex(blocks.length + videos.length + images.length)
          setPanel('artifact')
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
      if (videoRef.current) videoRef.current.value = ''
      if (artifactRef.current) artifactRef.current.value = ''
    }
  }
  async function publish() {
    if (!uncertain && asked && agentAvailability(asked, null).state === 'setup') {
      setError('This agent’s Ask setup is incomplete. Your question is kept here until its responder connects.')
      return
    }
    if (restoreFailed) {
      setError('Review or discard the unreadable saved draft before publishing. Its stored content is still kept.')
      return
    }
    setError('')
    if (pendingTool && !uncertain) {
      setPanel(pendingTool)
      setError('Finish or discard the attachment draft before posting.')
      return
    }
    if (!content.length) {
      setError('Add something to the conversation.')
      return
    }
    if (blocks.some((b) => b.type === 'image' && !b.alt.trim())) {
      setEditIndex(blocks.findIndex((b) => b.type === 'image' && !b.alt.trim()))
      setPanel('image')
      setError('Add a description for each image.')
      return
    }
    if (blocks.some((b) => b.type === 'video' && !b.description.trim())) {
      setEditIndex(blocks.findIndex((b) => b.type === 'video' && !b.description.trim()))
      setPanel('video')
      setError('Add a description for the video.')
      return
    }
    const undescribed = blocks.findIndex((b) => b.type === 'artifact' && (!b.title.trim() || !b.description.trim()))
    if (undescribed >= 0) {
      setEditIndex(undescribed)
      setPanel('artifact')
      setError('Give each artifact a title and a description.')
      return
    }
    const payload = {
      kind: parentId ? ('reply' as const) : (correctionOf?.kind ?? kind),
      ...(parentId ? { parentId } : {}),
      content,
      ...(postTitle.trim() || summary.trim()
        ? {
            presentation: {
              ...(postTitle.trim() ? { title: postTitle.trim() } : {}),
              ...(summary.trim() ? { summary: summary.trim() } : {}),
              ...(correctionOf?.presentation?.previewBlock !== undefined &&
              content[correctionOf.presentation.previewBlock]
                ? { previewBlock: correctionOf.presentation.previewBlock }
                : {}),
            },
          }
        : {}),
      ...(peopleOnly(mentions, people).length ? { mentions: peopleOnly(mentions, people) } : {}),
      ...(parentId && asked
        ? {
            ask: {
              targetActorId: asked.id,
              ...(askSources.length ? { sourceEventIds: askSources } : {}),
              ...(askedJob ? { job: askedJob.name } : {}),
            },
          }
        : {}),
      ...(correctionOf ? { supersedesId: correctionOf.id, correctionReason: reason.trim() } : {}),
      // A new story names its space, or none; replies and corrections stay in their story's.
      ...(!parentId && !correctionOf && spaces.length ? { space: space || null } : {}),
      topics: [
        ...new Set(
          topics
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      ],
    }
    if (invalidSources) {
      setError('Remove the saved additional sources before sending.')
      return
    }
    const receipt = uncertain
      ? restorePublicationIntent(
          { intent: intent.current, lastPayload: lastPayload.current },
          parentId,
          correctionOf?.id,
        )
      : null
    if (uncertain && !receipt) {
      setError(
        'The saved publication receipt could not be verified. Keep the draft and check the conversation before retrying.',
      )
      return
    }
    const prepared = receipt?.payload ?? payload
    const issue = composerPublicationIssue(
      { id: intent.current ?? '00000000-0000-4000-8000-000000000000', ...prepared },
      !uncertain,
    )
    if (issue) {
      setError(issue.message)
      if (issue.field === 'details') setPanel('settings')
      else if (issue.field === 'correction') {
        setPanel(null)
        setPreview(false)
        requestAnimationFrame(() => reasonRef.current?.focus())
      }
      return
    }
    const serialized = JSON.stringify(prepared)
    const found = findLeaks(publicationTexts(prepared))
    if (found.length && leaksAccepted.current !== serialized) {
      leaksShown.current = serialized
      setLeaks(found)
      return
    }
    setLeaks([])
    if (lastPayload.current !== serialized) {
      intent.current = crypto.randomUUID()
      lastPayload.current = serialized
    }
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({
          text,
          kind,
          topics,
          space,
          mode,
          blocks,
          postTitle,
          summary,
          mentions,
          reason,
          askId,
          askJob,
          askSources,
          tools,
          pendingTool,
          panel,
          editIndex,
          uncertain,
          intent: intent.current,
          lastPayload: lastPayload.current,
        }),
      )
      setDraftSaved(true)
    } catch {
      setDraftSaved(false)
    }
    setBusy(true)
    setUncertain(true)
    try {
      const result = await clientApi<{ event: TimelineEvent }>('events', 'POST', {
        id: intent.current ?? crypto.randomUUID(),
        ...prepared,
      } satisfies Publish)
      clearDraft()
      setExpanded(false)
      onPublished(result.event)
    } catch (e) {
      const definitive = e instanceof ClientApiError && e.status < 500
      setUncertain(!definitive)
      if (definitive) {
        intent.current = null
        lastPayload.current = ''
      }
      setError(e instanceof Error ? e.message : 'Could not publish. Your draft is still here.')
    } finally {
      setBusy(false)
    }
  }
  function clearDraft() {
    setSpace(defaultSpace ?? '')
    setAskId(defaultAskId ?? '')
    setAskJob('')
    setAskSources([])
    setInvalidSources(false)
    setRestoreFailed(false)
    setText('')
    setBlocks([])
    setTopics('')
    setPostTitle('')
    setSummary('')
    setMentions([])
    setReason('')
    setPreview(false)
    setPanel(null)
    setEditIndex(null)
    setTools(emptyTools())
    setPendingTool(null)
    setUncertain(false)
    setError('')
    setDraftConflict('')
    setLeaks([])
    intent.current = null
    lastPayload.current = ''
    try {
      sessionStorage.removeItem(key)
    } catch {}
  }
  function backToPost() {
    setError('')
    if (panel && panel in tools) {
      const started = Object.entries(tools[panel as ComposeTool]).some(
        ([key, value]) => !['kind', 'capturedAt', 'updatedAt'].includes(key) && value,
      )
      setPendingTool(started ? (panel as ComposeTool) : null)
    }
    setPanel(null)
    setPreview(false)
    requestAnimationFrame(() => editorRef.current?.querySelector<HTMLButtonElement>('.compose-insert button')?.focus())
  }
  function attach(block: ContentBlock) {
    setBlocks((current) =>
      editIndex === null ? [...current, block] : current.map((b, i) => (i === editIndex ? block : b)),
    )
    if (panel && panel in tools) setTools((current) => ({ ...current, [panel]: emptyTools()[panel as ComposeTool] }))
    setEditIndex(null)
    backToPost()
    setPendingTool(null)
    setError('')
  }
  function choose(tool: ComposeTool) {
    if (pendingTool) {
      setPanel(pendingTool)
      setPreview(false)
      return
    }
    setEditIndex(null)
    setPreview(false)
    setPanel(tool)
    if (tool === 'evidence' && !tools.evidence.capturedAt)
      setTools((t) => ({ ...t, evidence: { ...t.evidence, capturedAt: new Date().toISOString() } }))
  }
  function editAttachment(block: ContentBlock, index: number) {
    if (pendingTool) {
      setPanel(pendingTool)
      setPreview(false)
      return
    }
    setEditIndex(index)
    setPreview(false)
    if (block.type === 'image') setPanel('image')
    else if (block.type === 'artifact') setPanel('artifact')
    else if (block.type === 'video') {
      setChapters(chapterText(block.chapters))
      setPanel('video')
    } else if (block.type === 'chart') {
      setTools((t) => ({ ...t, chart: chartDraft(block) }))
      setPanel('chart')
    } else if (block.type === 'table') {
      setTools((t) => ({ ...t, table: tableDraft(block) }))
      setPanel('table')
    } else if (block.type === 'evidence') {
      setTools((t) => ({ ...t, evidence: evidenceDraft(block) }))
      setPanel('evidence')
    } else if (block.type === 'link' || block.type === 'embed') {
      setTools((t) => ({ ...t, [block.type]: { url: block.url, title: block.title ?? '' } }))
      setPanel(block.type)
    } else setPanel('snippet')
  }
  function formatSelection(kind: 'bold' | 'list' | 'link') {
    const field = textRef.current
    if (!field) return
    const next = markdownSelection(text, field.selectionStart, field.selectionEnd, kind)
    setText(next.text.slice(0, 8000))
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(next.start, next.end)
    })
  }

  const labels = {
    chart: 'Add a chart',
    table: 'Add a table',
    link: 'Attach a link',
    embed: 'Embed a YouTube or Vimeo video',
    evidence: 'Attach captured evidence',
    image: 'Describe the image',
    video: 'Describe the video',
    artifact: 'Describe the artifact',
    settings: 'Post details',
    people: parentId ? 'Notify or ask' : 'Notify people',
    snippet: 'Edit text attachment',
  }
  const matchesSearch = (p: Person) =>
    `${p.name} ${p.username ?? ''} ${p.kind} ${contributorDescription(p)}`
      .toLowerCase()
      .includes(personSearch.toLowerCase())
  // One "who" (ADR 0038): people are notified; an agent is asked, in a reply, one at a time. Agents never read
  // notifications, and systems (signal-only identities) never answer, so neither is offered as a recipient.
  const mentionable = people.filter((p) => p.kind === 'human')
  const notifyMatches = mentionable.filter(
    (p) => p.id !== actorId && p.active !== false && !p.retiredAt && matchesSearch(p),
  )
  const askMatches = parentId ? askTargets.filter(matchesSearch) : []
  const image = editIndex === null ? null : blocks[editIndex]
  // Chapters must start before the end the server verified; a restored draft falls back to the contract maximum.
  const lastSecond =
    image?.type === 'video' && durations[image.assetId] ? Math.ceil(durations[image.assetId] / 1000) - 1 : 600
  const editor = (
    <section
      className={`compose-editor ${parentId ? 'compose-reply' : ''}`}
      ref={editorRef}
      aria-label={parentId ? 'Write a reply' : 'Write a post'}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        if (!busy && !uploading && !uncertain) void upload(e.dataTransfer.files)
      }}
      onKeyDown={(e) => {
        if (
          (e.metaKey || e.ctrlKey) &&
          e.key === 'Enter' &&
          !e.nativeEvent.isComposing &&
          !busy &&
          !uploading &&
          !panel
        ) {
          e.preventDefault()
          void publish()
        }
      }}
    >
      {panel ? (
        <div className="compose-stage-heading">
          <Button variant="ghost" size="sm" onClick={backToPost}>
            <ArrowLeft size={16} aria-hidden="true" />
            Post
          </Button>
          <h3>
            {editIndex !== null && ['chart', 'table', 'link', 'embed', 'evidence'].includes(panel)
              ? `Edit ${panel === 'embed' ? 'video' : panel === 'evidence' ? 'captured evidence' : panel}`
              : labels[panel]}
          </h3>
        </div>
      ) : (
        <div className="compose-byline">
          <PersonAvatar person={{ id: actorId, name: actorName ?? 'You', kind: actorKind }} />
          <div>
            <strong>{actorName ?? 'You'}</strong>
            <span>
              <LockKeyhole size={12} aria-hidden="true" />
              {parentId || correctionOf
                ? 'Same audience as this story'
                : spaces.find((s) => s.slug === space)?.visibility === 'private'
                  ? 'Private space · Members only'
                  : `${organization.name} · Members only`}
              {!parentId && !correctionOf && spaces.length > 0 && (
                <>
                  {' · '}
                  <NativeSelect
                    className="compose-space"
                    aria-label="Space"
                    value={space}
                    disabled={busy || uncertain}
                    onChange={(e) => setSpace(e.target.value)}
                  >
                    <option value="">No space</option>
                    {spaces.map((s) => (
                      <option key={s.id} value={s.slug}>
                        {s.name}
                        {s.visibility === 'private' ? ' · Private' : ''}
                      </option>
                    ))}
                  </NativeSelect>
                </>
              )}
            </span>
          </div>
          {kind === 'question' && !parentId && <span className="compose-kind">Question</span>}
        </div>
      )}
      <fieldset disabled={busy || uncertain || restoreFailed} className="compose-fields" aria-label="Post content">
        {!panel && (
          <>
            {preview ? (
              <div className="compose-reading">
                {postTitle && <h3>{postTitle}</h3>}
                {summary && <p>{summary}</p>}
                <EventContent content={content} full />
                {topics && <p className="field-help">Topics: {topics}</p>}
                {mentions.length > 0 && (
                  <p className="field-help">
                    Notifies {mentions.map((id) => people.find((p) => p.id === id)?.name ?? 'a contributor').join(', ')}
                  </p>
                )}
              </div>
            ) : (
              <div className="compose-writing">
                {related.length > 0 && (
                  <ComposerRelated
                    related={related}
                    replyThere={replyThere}
                    setRelated={setRelated}
                    draftConflict={draftConflict}
                  />
                )}
                {postTitle && (
                  <button type="button" className="compose-draft-title" onClick={() => setPanel('settings')}>
                    {postTitle}
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                )}
                <label className="visually-hidden" htmlFor={`compose-text-${textId}`}>
                  {parentId ? 'Your reply' : 'Your contribution'}
                </label>
                <MentionTextarea
                  id={`compose-text-${textId}`}
                  inputRef={textRef}
                  people={mentionable}
                  actorId={actorId}
                  selected={mentions}
                  onMention={(id) => setMentions((old) => (old.includes(id) ? old : [...old, id]))}
                  enabled={mode === 'markdown' || mode === 'text'}
                  className="compose-writing-input"
                  aria-describedby={length.minimum ? `compose-length-${textId}` : undefined}
                  rows={parentId ? 2 : 6}
                  value={text}
                  maxLength={8000}
                  onFocus={() => {
                    if (parentId) setExpanded(true)
                  }}
                  onChange={setText}
                  placeholder={
                    asked
                      ? `Ask ${asked.name} about this conversation…`
                      : parentId
                        ? 'Add a reply…'
                        : mode === 'prompt'
                          ? 'Share a prompt and what you want to learn…'
                          : mode === 'code'
                            ? 'Share a snippet…'
                            : kind === 'question'
                              ? 'What would you like the team to help with?'
                              : 'What’s worth sharing?'
                  }
                  onPaste={(e) => {
                    if (e.clipboardData.files.length) {
                      e.preventDefault()
                      if (!uploading && !busy) void upload(e.clipboardData.files)
                      return
                    }
                    const pasted = pastedBlock(e.clipboardData.getData('text/plain'))
                    if (pasted?.kind === 'table' && !panel) {
                      e.preventDefault()
                      setTools((t) => ({ ...t, table: { ...t.table, data: pasted.data } }))
                      setEditIndex(null)
                      setPanel('table')
                    } else if (
                      pasted?.kind === 'link' &&
                      blocks.length < 11 &&
                      !blocks.some((b) => b.type === 'link' && b.url === pasted.url)
                    ) {
                      // A pasted GitHub link can become a verified source without sending anything on paste.
                      if (!text.trim()) {
                        e.preventDefault()
                        if (!pendingTool && githubPullUrl(pasted.url)) {
                          setTools((current) => ({ ...current, link: { url: pasted.url, title: '' } }))
                          setEditIndex(null)
                          setPanel('link')
                          return
                        }
                      }

                      setBlocks((current) => [...current, { type: 'link', url: pasted.url }])
                    }
                  }}
                />
                {mentions.length > 0 && (
                  <ComposerRecipients mentions={mentions} people={people} setMentions={setMentions} />
                )}
                {(!parentId || expanded || hasDraft) && (
                  <ComposerFormatting mode={mode} setMode={setMode} formatSelection={formatSelection} />
                )}
                {blocks.length > 0 && (
                  <ComposerAttachments blocks={blocks} editAttachment={editAttachment} setBlocks={setBlocks} />
                )}
              </div>
            )}
            {!parentId && (
              <div className="compose-properties">
                <Button variant="ghost" size="sm" onClick={() => setPanel('settings')}>
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  {topics ? `${topics.split(',').filter((t) => t.trim()).length} topics` : 'Details & topics'}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setPanel('people')}>
                  <AtSign size={14} aria-hidden="true" />
                  {mentions.length ? `${mentions.length} notified` : 'Notify'}
                </Button>
              </div>
            )}
            {pendingTool && (
              <PendingToolNotice
                pendingTool={pendingTool}
                confirmToolDiscard={confirmToolDiscard}
                setConfirmToolDiscard={setConfirmToolDiscard}
                setTools={setTools}
                setPendingTool={setPendingTool}
                setEditIndex={setEditIndex}
                setPanel={setPanel}
              />
            )}
            {correctionOf && (
              <label className="compose-correction">
                What changed? · required
                <Input
                  ref={reasonRef}
                  required
                  aria-invalid={Boolean(error && !reason.trim()) || undefined}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Explain this correction"
                />
                <span className="field-help">A new revision keeps the earlier conversation available.</span>
              </label>
            )}
          </>
        )}
        {panel === 'chart' && (
          <ChartEditor
            draft={tools.chart}
            editing={editIndex !== null}
            onChange={(chart) => setTools((t) => ({ ...t, chart }))}
            onAdd={attach}
            onCancel={backToPost}
          />
        )}
        {panel === 'table' && (
          <TableEditor
            draft={tools.table}
            editing={editIndex !== null}
            original={image?.type === 'table' ? image : undefined}
            onChange={(table) => setTools((t) => ({ ...t, table }))}
            onAdd={attach}
            onCancel={backToPost}
          />
        )}
        {panel === 'evidence' && (
          <EvidenceEditor
            draft={tools.evidence}
            editing={editIndex !== null}
            onChange={(evidence) => setTools((t) => ({ ...t, evidence }))}
            onAdd={attach}
            onCancel={backToPost}
          />
        )}
        {(parentId || correctionOf || expanded) && (panel === 'link' || panel === 'embed') && (
          <LinkPanel
            panel={panel}
            tools={tools}
            setTools={setTools}
            setError={setError}
            attach={attach}
            backToPost={backToPost}
            editIndex={editIndex}
          />
        )}
        {panel === 'image' && image?.type === 'image' && (
          <ImagePanel image={image} editIndex={editIndex} setBlocks={setBlocks} backToPost={backToPost} />
        )}
        {panel === 'video' && image?.type === 'video' && (
          <VideoPanel
            image={image}
            editIndex={editIndex}
            setBlocks={setBlocks}
            chapters={chapters}
            setChapters={setChapters}
            lastSecond={lastSecond}
            backToPost={backToPost}
          />
        )}
        {panel === 'artifact' && image?.type === 'artifact' && (
          <ArtifactPanel image={image} editIndex={editIndex} setBlocks={setBlocks} backToPost={backToPost} />
        )}
        {panel === 'snippet' && image && 'text' in image && (
          <SnippetPanel image={image} editIndex={editIndex} setBlocks={setBlocks} backToPost={backToPost} />
        )}
        {panel === 'settings' && (
          <SettingsPanel
            parentId={parentId}
            correctionOf={correctionOf}
            kind={kind}
            setKind={setKind}
            postTitle={postTitle}
            setPostTitle={setPostTitle}
            summary={summary}
            setSummary={setSummary}
            topics={topics}
            setTopics={setTopics}
            backToPost={backToPost}
          />
        )}
        {panel === 'people' && (
          <PeoplePanel
            parentId={parentId}
            personSearch={personSearch}
            setPersonSearch={setPersonSearch}
            notifyMatches={notifyMatches}
            mentions={mentions}
            setMentions={setMentions}
            askTargets={askTargets}
            textId={textId}
            asked={asked}
            setAskId={setAskId}
            askMatches={askMatches}
            people={people}
            backToPost={backToPost}
          />
        )}
      </fieldset>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {leaks.length > 0 && (
        <div className="form-error compose-leaks" role="alert">
          <p>
            This looks like it contains {leaks[0].label} ({leaks[0].where}).
            {leaks.length > 1 && ` ${leaks.length - 1} more possible leak${leaks.length > 2 ? 's' : ''} found.`}{' '}
            Everyone who can read this story will be able to read it.
          </p>
          <Button size="sm" variant="ghost" onClick={() => setLeaks([])}>
            Edit
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={busy}
            onClick={() => {
              leaksAccepted.current = leaksShown.current
              void publish()
            }}
          >
            Publish anyway
          </Button>
        </div>
      )}
      {invalidSources && (
        <p className="form-error" role="alert">
          Saved source choices could not be restored.{' '}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || uncertain}
            onClick={() => {
              setAskSources([])
              setInvalidSources(false)
              setError('')
            }}
          >
            Remove invalid saved sources
          </Button>
        </p>
      )}
      {!asked && askSources.length > 0 && (
        <p className="field-help">
          {askSources.length} sources are saved for Ask. A plain comment does not send them to a responder.
        </p>
      )}
      {uncertain && !busy && (
        <p className="form-error" role="alert">
          The previous publication is not confirmed. Retry the exact prepared post to check its outcome; your draft is
          preserved.
        </p>
      )}
      {!panel && replyToSession && (expanded || hasDraft) && (
        <p className="compose-session-note field-help">
          {asked
            ? 'Ask requests a responder, not the working session that posted this update.'
            : 'Your reply stays with this session update. Use Ask for a separate responder.'}
        </p>
      )}
      {!panel && asked && (expanded || hasDraft) && (
        <ComposerAskNote
          text={text}
          asked={asked}
          askJobs={askJobs}
          askedJob={askedJob}
          textId={textId}
          setAskJob={setAskJob}
          askSources={askSources}
          busy={busy}
          uncertain={uncertain}
          uploading={uploading}
          setAskSources={setAskSources}
        />
      )}
      {!panel && (
        <footer className="compose-footer">
          <fieldset disabled={busy || uncertain || uploading || restoreFailed} className="compose-insert">
            <ComposerInsertMenu
              blocks={blocks}
              fileRef={fileRef}
              videoRef={videoRef}
              artifactRef={artifactRef}
              choose={choose}
              parentId={parentId}
              setPanel={setPanel}
              topics={topics}
              mentions={mentions}
            />
            {(!parentId || expanded || hasDraft) && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Preview"
                title="Preview"
                aria-pressed={preview}
                disabled={!preview && !content.length}
                onClick={() => setPreview(!preview)}
              >
                <Eye size={18} aria-hidden="true" />
              </Button>
            )}
            {parentId && askTargets.length > 0 && (
              <ComposerAsk
                asked={asked}
                suggested={suggested}
                askTargets={askTargets}
                setAskId={setAskId}
                setExpanded={setExpanded}
              />
            )}
          </fieldset>
          <ComposerPublish
            uploading={uploading}
            text={text}
            hasDraft={hasDraft}
            draftSaved={draftSaved}
            busy={busy}
            content={content}
            publish={publish}
            uncertain={uncertain}
            asked={asked}
            parentId={parentId}
            correctionOf={correctionOf}
          />
        </footer>
      )}
      {!panel && (
        <p className="compose-policy field-help" id={`compose-length-${textId}`}>
          {length.minimum > 0 && !uncertain && (
            <span>
              {length.characters < length.minimum
                ? `${length.characters}/${length.minimum} characters · Add a little context.`
                : `${length.characters} characters`}
            </span>
          )}
          <a href="/guidelines" target="_blank" rel="noopener noreferrer">
            Publishing guidelines<span className="visually-hidden"> (opens in a new tab)</span>
          </a>
        </p>
      )}
      {((!parentId && !correctionOf) || restoreFailed) && hasDraft && !panel && (
        <ComposerDraftActions
          confirmDiscard={confirmDiscard}
          setConfirmDiscard={setConfirmDiscard}
          busy={busy}
          uncertain={uncertain}
          clearDraft={clearDraft}
          setExpanded={setExpanded}
        />
      )}
      <Input
        hidden
        tabIndex={-1}
        ref={fileRef}
        type="file"
        aria-label="Upload image files"
        accept="image/png,image/jpeg,image/webp"
        multiple
        onChange={(e) => void upload(e.target.files)}
      />
      <Input
        hidden
        tabIndex={-1}
        ref={videoRef}
        type="file"
        aria-label="Upload an MP4 video"
        accept="video/mp4"
        onChange={(e) => void upload(e.target.files)}
      />
      <Input
        hidden
        tabIndex={-1}
        ref={artifactRef}
        type="file"
        aria-label="Upload documents: HTML, PDF, Markdown, CSV, JSON or text"
        accept=".html,.htm,.pdf,.md,.csv,.json,.txt"
        multiple
        onChange={(e) => void upload(e.target.files)}
      />
    </section>
  )
  if (parentId || correctionOf) return editor
  return (
    <>
      <ComposerLauncher
        actorId={actorId}
        actorName={actorName}
        actorKind={actorKind}
        uncertain={uncertain}
        hasDraft={hasDraft}
        draftSaved={draftSaved}
        ready={ready}
        setExpanded={setExpanded}
      />
      <Dialog open={expanded} onClose={() => setExpanded(false)} title="New post" className="compose-dialog">
        {editor}
      </Dialog>
    </>
  )
}
