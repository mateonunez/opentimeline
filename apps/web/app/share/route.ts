import { createHash } from 'node:crypto'
import {
  artifactLimits,
  type ContentBlock,
  type Principal,
  type SearchFeed,
  type TimelineEvent,
  videoLimits,
} from '@opentimeline/events'
import { apiUrl, browserAuthorization, serverApi } from '@/lib/api'
import { sharedDraft } from '@/lib/quick-capture'

export const dynamic = 'force-dynamic'

// Four images, one video and four artifacts at their own limits, plus the form's text.
const maxBody = 4 * 8 * 1024 * 1024 + videoLimits.bytes + 4 * artifactLimits.bytes + 64 * 1024

/** One shared file uploaded as the composer would, or null when it is too large or the API refuses it. */
async function uploadShared(file: File, authorization: string): Promise<ContentBlock | null> {
  const artifact = /\.(html?|pdf|md|csv|json|txt)$/i.test(file.name),
    video = file.type === 'video/mp4' || /\.mp4$/i.test(file.name)
  const [path, field, limit] = artifact
    ? ['assets/artifact', 'artifact', artifactLimits.bytes]
    : video
      ? ['assets/video', 'video', videoLimits.bytes]
      : ['assets', 'image', 8 * 1024 * 1024]
  if (file.size > limit) return null
  const form = new FormData()
  form.set(field, file)
  const response = await fetch(apiUrl(path), {
    method: 'POST',
    headers: { authorization },
    body: form,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(video ? 300000 : 120000),
  }).catch(() => null)
  if (!response?.ok) return null
  const { id } = (await response.json()) as { id: string }
  // Descriptions stay empty: the composer asks for them before anything is published.
  return artifact
    ? { type: 'artifact', assetId: id, title: file.name.slice(0, 160) || 'Shared file', description: '' }
    : video
      ? { type: 'video', assetId: id, description: '' }
      : { type: 'image', assetId: id, alt: '' }
}

/** The story's current root: a reply matched, so follow the original root's corrections to the latest one. */
async function currentRoot(id: string) {
  let current = id
  for (let hop = 0; hop < 5; hop++) {
    const response = await serverApi(`events/${current}`).catch(() => null)
    const next = response?.ok ? ((await response.json()) as TimelineEvent).supersededById : null
    if (!next) break
    current = next
  }
  return current
}

// A relative Location keeps the host the reader used: behind next start, request.url may say localhost instead.
const seeOther = (location: string) => new Response(null, { status: 303, headers: { location } })

const attribute = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Share to Timeline (the installed app's share target, or `/share?text=…&url=…` from anywhere else): the shared text,
 * address and files land in your For you draft, which opens for you to finish. Nothing is published from here.
 */
async function share(request: Request) {
  const url = new URL(request.url)
  const authorization = await browserAuthorization()
  if (!authorization) {
    // The session cookie is SameSite=strict: a link from another site (the bookmarklet's usual case) arrives without
    // it. Reloading the same address from this page makes the navigation same-site, so the cookie comes along; a
    // share link from any site can therefore open a draft, like a share-intent link, and still publishes nothing.
    if (request.method === 'GET' && !url.searchParams.has('reloaded')) {
      url.searchParams.set('reloaded', '1')
      return new Response(
        `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${attribute(url.pathname + url.search)}"><title>Opening Timeline</title>`,
        {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
            'content-security-policy': "default-src 'none'; base-uri 'none'; form-action 'none'",
          },
        },
      )
    }
    // Signed out for real: a GET keeps its words through sign-in; shared files cannot survive the detour.
    url.searchParams.delete('reloaded')
    const next = request.method === 'GET' ? url.pathname + url.search : '/'
    return seeOther(`/login?next=${encodeURIComponent(next)}`)
  }
  let fields: { title?: string | null; text?: string | null; url?: string | null; description?: string | null } = {
    title: url.searchParams.get('title'),
    text: url.searchParams.get('text'),
    url: url.searchParams.get('url'),
    description: url.searchParams.get('description'),
  }
  const files: File[] = []
  if (request.method === 'POST') {
    if (Number(request.headers.get('content-length') ?? 0) > maxBody)
      return new Response('Shared files are too large for one post.', { status: 413 })
    const form = await request.formData().catch(() => null)
    if (!form) return new Response('The share could not be read.', { status: 400 })
    const value = (name: string) => (typeof form.get(name) === 'string' ? (form.get(name) as string) : null)
    fields = { title: value('title'), text: value('text'), url: value('url'), description: value('description') }
    for (const entry of form.getAll('files')) if (entry instanceof File && entry.size) files.push(entry)
  }
  const me = await serverApi('me').catch(() => null)
  if (!me?.ok) return seeOther('/login')
  const principal = (await me.json()) as Principal
  const draft = sharedDraft(fields)
  const blocks: ContentBlock[] = [...draft.blocks]
  const counts = { image: 0, video: 0, artifact: 0 }
  const caps = { image: 4, video: videoLimits.perContribution, artifact: artifactLimits.perContribution }
  let skipped = 0
  for (const file of files) {
    const block = blocks.length < 11 ? await uploadShared(file, authorization) : null
    const type = block?.type as keyof typeof counts | undefined
    if (!block || !type || counts[type] >= caps[type]) {
      skipped++
      continue
    }
    counts[type]++
    blocks.push(block)
  }
  if (skipped)
    draft.text = [draft.text, `(${skipped} shared file${skipped === 1 ? '' : 's'} could not be attached.)`]
      .filter(Boolean)
      .join('\n\n')
  // Stories that already carry this link card, so the composer can offer a reply there instead of a new story.
  const link = blocks.find((block) => block.type === 'link')
  const related = link
    ? await serverApi(`search?${new URLSearchParams({ link: link.url, collapse: 'story', limit: '3' })}`)
        .then((response) => (response.ok ? (response.json() as Promise<SearchFeed>) : null))
        .then((found) =>
          Promise.all(
            (found?.items ?? []).map(async (item) => ({
              id: item.parentId ? await currentRoot(item.conversationId) : item.id,
              title: (found?.stories?.[item.conversationId] ?? item.presentation?.title ?? 'A story').slice(0, 160),
            })),
          ),
        )
        .catch(() => [])
    : []
  // The extension's id, when it holds a screenshot for the composer to collect (ADR 0063).
  const capture = /^[a-p]{32}$/.test(url.searchParams.get('capture') ?? '') ? url.searchParams.get('capture') : null
  // The same key the For you composer keeps its draft under; an unfinished draft gets the share appended (sharing the
  // same page again adds neither its text nor its link card twice), and a draft waiting on an uncertain publication
  // (intent) is left exactly as it is.
  const key = `timeline:draft:${principal.organization.id}:${principal.actor.id}:home`
  const data = JSON.stringify({ key, text: draft.text, blocks, related, capture }).replace(/</g, '\\u003c')
  const script = `(()=>{const s=${data};let d={};try{d=JSON.parse(sessionStorage.getItem(s.key)||'{}')||{}}catch{}
if(!d.intent){const t=typeof d.text==='string'?d.text:'',b=Array.isArray(d.blocks)?d.blocks:[],have=new Set(b.filter(x=>x&&x.type==='link').map(x=>x.url));
d.text=(s.text&&t.includes(s.text)?t:[t,s.text].filter(Boolean).join('\\n\\n')).slice(0,8000);d.blocks=[...b,...s.blocks.filter(x=>!(x.type==='link'&&have.has(x.url)))].slice(0,11);d.mode=d.mode||'markdown';d.related=s.related;if(s.capture)d.capture=s.capture;try{sessionStorage.setItem(s.key,JSON.stringify(d))}catch{}}
location.replace('/#compose-home')})()`
  const hash = createHash('sha256').update(script).digest('base64')
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sharing to Timeline</title><p>Opening your draft…</p><script>${script}</script>`,
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'content-security-policy': `default-src 'none'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'`,
      },
    },
  )
}

export { share as GET, share as POST }
