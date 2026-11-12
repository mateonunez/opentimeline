'use client'
import type { ContentBlock, Person, TimelineEvent } from '@opentimeline/events'
import { artifactLimits } from '@opentimeline/events'
import {
  AtSign,
  ChartNoAxesCombined,
  FileSearch,
  FileText,
  Film,
  ImagePlus,
  Link2,
  MessageCircleQuestion,
  Play,
  Plus,
  SlidersHorizontal,
  Table2,
} from 'lucide-react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { Button } from '@/components/ui/button'
import { agentAvailability, jobAskedFor } from '@/lib/ask-target'
import { type ComposeTool, contributorDescription } from '@/lib/compose-tools'
import { composerDraftNotice } from '@/lib/composer-draft'
import { AgentAvailability, AgentSetupNote } from './agent-availability'
import { AskSources } from './ask-sources'
import { PersonAvatar } from './person-avatar'
import { ActionMenu } from './ui/action-menu'

const answerOnly = 'Answers from this conversation, without tools.'

type AskJob = NonNullable<Person['askJobs']>[number]

/** Offers the job a question names in words while Answer is still chosen. */
export function AskJobHint({
  who,
  text,
  jobs,
  chosen,
  choose,
}: {
  who: string
  text: string
  jobs: AskJob[]
  chosen?: AskJob
  choose: (name: string) => void
}) {
  const named = chosen ? undefined : jobAskedFor(text, jobs)
  if (!named) return null
  return (
    <p className="ask-job-hint" role="status">
      {who} answers in text unless you choose {named.title}.
      <Button type="button" variant="ghost" size="sm" onClick={() => choose(named.name)}>
        Use {named.title}
      </Button>
    </p>
  )
}

export function ComposerAskNote({
  text,
  asked,
  askJobs,
  askedJob,
  textId,
  setAskJob,
  askSources,
  busy,
  uncertain,
  uploading,
  setAskSources,
}: {
  text: string
  asked: Person
  askJobs: AskJob[]
  askedJob?: AskJob
  textId: string
  setAskJob: (name: string) => void
  askSources: string[]
  busy: boolean
  uncertain: boolean
  uploading: boolean
  setAskSources: Dispatch<SetStateAction<string[]>>
}) {
  return (
    <div className="compose-ask-note">
      <AgentAvailability person={asked} />
      <AgentSetupNote person={asked} />
      {askJobs.length > 0 ? (
        <fieldset className="compose-ask-jobs">
          <legend>What should {asked.name} do?</legend>
          {[{ name: '', title: 'Answer', description: answerOnly }, ...askJobs].map((j) => (
            <label key={j.name}>
              <input
                type="radio"
                name={`ask-job-${textId}`}
                checked={(askedJob?.name ?? '') === j.name}
                onChange={() => setAskJob(j.name)}
              />
              <span>
                <strong>{j.title}</strong>
                <small>{j.description}</small>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="compose-ask-capability field-help">{answerOnly}</p>
      )}
      <AskJobHint who={asked.name} text={text} jobs={askJobs} chosen={askedJob} choose={setAskJob} />
      <AskSources value={askSources} disabled={busy || uncertain || uploading} onChange={setAskSources} />
      <details>
        <summary>What does {asked.name} receive?</summary>
        <p>
          This conversation up to your question plus any additional contributions you explicitly select; later updates
          and unselected story history are excluded. Images are described by their alt text, charts include their data
          and linked pages are not fetched. The local responder has no shell, live metrics or game tools and does not
          join the author's working session. Ask requests an answer, not an operational change.
        </p>
        {askJobs.length > 0 && (
          <p>
            A job runs a program that {asked.name}'s operator configured on their own machine. The responder only writes
            the data the program needs; it never runs commands. Its responsible person chooses which jobs anyone may ask
            for.
          </p>
        )}
      </details>
    </div>
  )
}

export function ComposerInsertMenu({
  blocks,
  fileRef,
  videoRef,
  artifactRef,
  choose,
  parentId,
  setPanel,
  topics,
  mentions,
}: {
  blocks: ContentBlock[]
  fileRef: RefObject<HTMLInputElement | null>
  videoRef: RefObject<HTMLInputElement | null>
  artifactRef: RefObject<HTMLInputElement | null>
  choose: (tool: ComposeTool) => void
  parentId?: string
  setPanel: (panel: 'settings' | 'people') => void
  topics: string
  mentions: string[]
}) {
  return (
    <ActionMenu label="Add content" triggerLabel="Add content" icon={<Plus size={18} aria-hidden="true" />}>
      {(close) => (
        <>
          <button
            type="button"
            disabled={blocks.length >= 11}
            onClick={() => {
              close()
              fileRef.current?.click()
            }}
          >
            <ImagePlus size={16} aria-hidden="true" />
            Image…
          </button>
          <button
            type="button"
            disabled={blocks.length >= 11 || blocks.some((b) => b.type === 'video')}
            onClick={() => {
              close()
              videoRef.current?.click()
            }}
          >
            <Film size={16} aria-hidden="true" />
            Video…
          </button>
          <button
            type="button"
            disabled={
              blocks.length >= 11 ||
              blocks.filter((b) => b.type === 'artifact').length >= artifactLimits.perContribution
            }
            onClick={() => {
              close()
              artifactRef.current?.click()
            }}
          >
            <FileText size={16} aria-hidden="true" />
            Artifact…
          </button>
          {(['chart', 'table', 'link', 'embed', 'evidence'] as const).map((tool) => (
            <button
              type="button"
              key={tool}
              disabled={blocks.length >= 11}
              onClick={() => {
                close()
                choose(tool)
              }}
            >
              {tool === 'chart' ? (
                <ChartNoAxesCombined size={16} aria-hidden="true" />
              ) : tool === 'table' ? (
                <Table2 size={16} aria-hidden="true" />
              ) : tool === 'evidence' ? (
                <FileSearch size={16} aria-hidden="true" />
              ) : tool === 'embed' ? (
                <Play size={16} aria-hidden="true" />
              ) : (
                <Link2 size={16} aria-hidden="true" />
              )}
              {tool === 'embed'
                ? 'YouTube or Vimeo'
                : tool === 'evidence'
                  ? 'Captured evidence'
                  : tool.charAt(0).toUpperCase() + tool.slice(1)}
              …
            </button>
          ))}
          {parentId && (
            <>
              <button
                type="button"
                onClick={() => {
                  close()
                  setPanel('settings')
                }}
              >
                <SlidersHorizontal size={16} aria-hidden="true" />
                {topics ? `${topics.split(',').filter((t) => t.trim()).length} topics…` : 'Details & topics…'}
              </button>
              <button
                type="button"
                onClick={() => {
                  close()
                  setPanel('people')
                }}
              >
                <AtSign size={16} aria-hidden="true" />
                {mentions.length ? `${mentions.length} notified…` : 'Notify or ask…'}
              </button>
            </>
          )}
        </>
      )}
    </ActionMenu>
  )
}

export function ComposerAsk({
  asked,
  suggested,
  askTargets,
  setAskId,
  setExpanded,
}: {
  asked?: Person
  suggested?: Person
  askTargets: Person[]
  setAskId: (id: string) => void
  setExpanded: (expanded: boolean) => void
}) {
  return asked || suggested ? (
    <Button
      variant="ghost"
      size="sm"
      className="compose-ask"
      aria-pressed={Boolean(asked)}
      title={
        asked
          ? `${asked.name} will be asked to answer. Select to post a plain reply instead.`
          : `Ask ${suggested?.name} to answer this reply`
      }
      onClick={() => {
        setAskId(asked ? '' : (suggested?.id ?? ''))
        if (!asked) setExpanded(true)
      }}
    >
      <MessageCircleQuestion size={16} aria-hidden="true" />
      <span>Ask {(asked ?? suggested)?.name}</span>
    </Button>
  ) : (
    <ActionMenu
      label="Ask an agent to answer"
      triggerLabel="Ask"
      icon={<MessageCircleQuestion size={18} aria-hidden="true" />}
    >
      {(close) =>
        // Responders that checked in come first; a shared name shows which runtime answers.
        [...askTargets]
          .sort(
            (a, b) => Number(agentAvailability(b).state === 'recent') - Number(agentAvailability(a).state === 'recent'),
          )
          .map((person) => {
            const jobs = person.askJobs?.filter((j) => j.enabled).map((j) => j.title)
            return (
              <button
                type="button"
                key={person.id}
                title={contributorDescription(person)}
                onClick={() => {
                  setAskId(person.id)
                  setExpanded(true)
                  close()
                }}
              >
                <PersonAvatar person={person} />
                <span className="compose-ask-target">
                  <span>
                    {person.name}
                    {person.agent && askTargets.some((o) => o.id !== person.id && o.name === person.name) && (
                      <small> · {person.agent.client}</small>
                    )}
                  </span>
                  <small>
                    <AgentAvailability person={person} />
                    {jobs?.length ? ` · ${jobs.join(', ')}` : ''}
                  </small>
                </span>
              </button>
            )
          })
      }
    </ActionMenu>
  )
}

export function ComposerPublish({
  uploading,
  text,
  hasDraft,
  draftSaved,
  busy,
  content,
  publish,
  uncertain,
  asked,
  parentId,
  correctionOf,
}: {
  uploading: boolean
  text: string
  hasDraft: boolean
  draftSaved: boolean
  busy: boolean
  content: ContentBlock[]
  publish: () => Promise<void>
  uncertain: boolean
  asked?: Person
  parentId?: string
  correctionOf?: TimelineEvent
}) {
  return (
    <div className="compose-publish">
      <span role="status">
        {(hasDraft || uncertain) && !draftSaved
          ? composerDraftNotice(false)
          : uploading
            ? 'Uploading…'
            : text.length > 7500
              ? `${8000 - text.length} characters left`
              : hasDraft || uncertain
                ? composerDraftNotice(draftSaved, uncertain)
                : ''}
      </span>
      <Button
        variant="solid"
        loading={busy}
        disabled={
          busy ||
          uploading ||
          !content.length ||
          (!uncertain && asked && agentAvailability(asked, null).state === 'setup')
        }
        onClick={() => void publish()}
      >
        {uncertain
          ? 'Retry exact post'
          : asked
            ? 'Send question'
            : parentId
              ? 'Reply'
              : correctionOf
                ? 'Publish correction'
                : 'Post'}
      </Button>
    </div>
  )
}

export function ComposerDraftActions({
  confirmDiscard,
  setConfirmDiscard,
  busy,
  uncertain,
  clearDraft,
  setExpanded,
}: {
  confirmDiscard: boolean
  setConfirmDiscard: (value: boolean) => void
  busy: boolean
  uncertain: boolean
  clearDraft: () => void
  setExpanded: (expanded: boolean) => void
}) {
  return (
    <div className="compose-draft-actions">
      {confirmDiscard ? (
        <>
          <span>Discard this draft?</span>
          <Button variant="ghost" size="sm" onClick={() => setConfirmDiscard(false)}>
            Keep writing
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={busy || uncertain}
            onClick={() => {
              clearDraft()
              setConfirmDiscard(false)
              setExpanded(false)
            }}
          >
            Discard
          </Button>
        </>
      ) : (
        <>
          <span>
            <kbd>⌘</kbd>/<kbd>Ctrl</kbd> + <kbd>Enter</kbd> to post
          </span>
          <Button variant="ghost" size="sm" disabled={busy || uncertain} onClick={() => setConfirmDiscard(true)}>
            Discard draft…
          </Button>
        </>
      )}
    </div>
  )
}

export function ComposerLauncher({
  actorId,
  actorName,
  actorKind,
  uncertain,
  hasDraft,
  draftSaved,
  ready,
  setExpanded,
}: {
  actorId: string
  actorName?: string
  actorKind: Person['kind']
  uncertain: boolean
  hasDraft: boolean
  draftSaved: boolean
  ready: boolean
  setExpanded: (expanded: boolean) => void
}) {
  return (
    <div className="compose-launcher">
      <PersonAvatar person={{ id: actorId, name: actorName ?? 'You', kind: actorKind }} />
      <button
        type="button"
        id="compose-home"
        onClick={(e) => {
          // Safari does not focus a clicked button; the dialog returns focus to whatever opened it. A forwarded click
          // (the sidebar's New post) leaves focus on that control instead.
          if (e.isTrusted) e.currentTarget.focus({ preventScroll: true })
          setExpanded(true)
        }}
        disabled={!ready}
      >
        <span>
          <strong>
            {uncertain ? 'Check your previous post' : hasDraft ? 'Continue your draft' : 'Share an update…'}
          </strong>
          <small role="status" className={(hasDraft || uncertain) && !draftSaved ? 'compose-draft-unsaved' : undefined}>
            {uncertain || hasDraft
              ? composerDraftNotice(draftSaved, uncertain)
              : 'A thought, a finding, something worth sharing.'}
          </small>
        </span>
        <Plus size={20} aria-hidden="true" />
      </button>
    </div>
  )
}
