import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

/**
 * GitHub as a system (ADR 0031, 0033): poll the configured repositories and print signals as JSON lines for
 * `pnpm signals:send`. Pull requests, the default branch's CI and releases; a merge that skipped review and touched
 * something sensitive, or was large, needs its responsible person.
 */
export interface PullRequest {
  number: number
  title: string
  html_url: string
  state: 'open' | 'closed'
  draft?: boolean
  merged_at: string | null
  created_at: string
  updated_at: string
  user: { login: string } | null
  merged_by?: { login: string } | null
}
export interface Review {
  user: { login: string } | null
  state: string
}
export interface ChangedFile {
  filename: string
  additions: number
  deletions: number
}
const sensitive: [RegExp, string][] = [
  [/(^|\/)migrations?\/|\.sql$/i, 'migrations'],
  [/(^|\/)\.github\/workflows\//, 'CI workflows'],
  [/(^|[/_.-])(auth|credentials?|secrets?|tokens?|passwords?|permissions?)([/_.-]|$)/i, 'credentials or access'],
  [/(^|\/)(Dockerfile|compose[^/]*\.ya?ml|terraform\/|k8s\/|kubernetes\/|helm\/)/i, 'infrastructure'],
  // The release manifest changes on every release PR; only the release rules are sensitive.
  [/(^|\/)release-please-config\.json$/, 'release configuration'],
]
/** Why a merged pull request needs a person, or an empty list when it does not. */
export function mergeRisk(pr: PullRequest, files: ChangedFile[], reviews: Review[]): string[] {
  const author = pr.user?.login
  const reviewed = reviews.some((r) => r.state === 'APPROVED' && r.user?.login && r.user.login !== author)
  if (reviewed || !pr.merged_at) return []
  const touched = [
    ...new Set(files.flatMap((f) => sensitive.filter(([p]) => p.test(f.filename)).map(([, why]) => why))),
  ]
  const lines = files.reduce((n, f) => n + f.additions + f.deletions, 0)
  return [...touched, ...(lines > 800 ? [`${lines} lines changed`] : [])]
}
/** A stable UUID for one observation, so a re-poll is a duplicate rather than a new signal. */
export function observationId(key: string): string {
  const h = createHash('sha256').update(key).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((Number.parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const at = (iso: string) => new Date(iso).toISOString()
export function pullSignal(repo: string, pr: PullRequest, risk: string[] = []) {
  const state = pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : pr.draft ? 'draft' : 'open'
  const summary = risk.length
    ? `${repo}#${pr.number} merged without review: ${risk.join(', ')}`
    : `${repo}#${pr.number} ${state}: ${pr.title}`
  return {
    id: observationId(`${repo}#${pr.number}:${state}:${pr.updated_at}`),
    kind: 'pr.state',
    subject: `github:${repo.toLowerCase()}#${pr.number}`,
    state,
    attention: risk.length ? 'attention' : 'none',
    summary: summary.slice(0, 280),
    url: pr.html_url,
    occurredAt: at(pr.merged_at ?? pr.updated_at),
    attributes: {
      title: pr.title.slice(0, 500),
      author: pr.user?.login ?? '',
      ...(pr.merged_by ? { mergedBy: pr.merged_by.login } : {}),
      ...(risk.length ? { risk: risk.join(', ').slice(0, 500) } : {}),
    },
  }
}
export function runSignal(
  repo: string,
  run: {
    id: number
    name: string
    conclusion: string | null
    html_url: string
    updated_at: string
    head_branch: string
  },
) {
  const failed = ['failure', 'timed_out', 'startup_failure'].includes(run.conclusion ?? '')
  // One condition per workflow: a green check must not close a failed release.
  const workflow =
    run.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'run'
  return {
    id: observationId(`${repo}/runs/${run.id}:${run.conclusion}`),
    kind: `ci.${/^[a-z]/.test(workflow) ? workflow : `w-${workflow}`}`,
    subject: `github:${repo.toLowerCase()}`,
    state: (run.conclusion ?? 'unknown').replace(/[^a-z_]/g, '_'),
    attention: failed ? 'attention' : 'none',
    summary: `${repo} ${run.head_branch}: ${run.name} ${run.conclusion}`.slice(0, 280),
    url: run.html_url,
    occurredAt: at(run.updated_at),
    attributes: { workflow: run.name.slice(0, 500), run: run.id },
  }
}
export function releaseSignal(
  repo: string,
  release: { tag_name: string; html_url: string; published_at: string; name: string | null },
) {
  return {
    id: observationId(`${repo}/releases/${release.tag_name}`),
    kind: 'release.published',
    subject: `github:${repo.toLowerCase()}/releases/${release.tag_name}`,
    state: 'published',
    attention: 'none',
    summary: `${repo} released ${release.name || release.tag_name}`.slice(0, 280),
    url: release.html_url,
    occurredAt: at(release.published_at),
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repos = (process.env.TIMELINE_GITHUB_REPOS ?? '')
    .split(',')
    .map((r) => r.trim())
    .filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r))
  const token = process.env.GITHUB_TOKEN
  if (!repos.length || !token)
    throw new Error('Set TIMELINE_GITHUB_REPOS=owner/repo,… and GITHUB_TOKEN (read-only is enough).')
  const cursorFile = process.env.TIMELINE_GITHUB_CURSOR ?? '.local/github-signals.json'
  const seen: Record<string, string> = JSON.parse(await readFile(cursorFile, 'utf8').catch(() => '{}'))
  const api = async <T>(path: string): Promise<T> => {
    const response = await fetch(`https://api.github.com/${path}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
      },
    })
    if (!response.ok) throw new Error(`GitHub ${path.split('?')[0]} returned ${response.status}`)
    return (await response.json()) as T
  }
  const emit = (signal: object) => console.log(JSON.stringify(signal))
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  for (;;) {
    for (const repo of repos) {
      try {
        const last = seen[repo] ?? since
        const pulls = await api<PullRequest[]>(`repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=30`)
        for (const pr of pulls.filter((p) => p.updated_at > last).reverse()) {
          const risk = pr.merged_at
            ? mergeRisk(
                pr,
                await api<ChangedFile[]>(`repos/${repo}/pulls/${pr.number}/files?per_page=100`),
                await api<Review[]>(`repos/${repo}/pulls/${pr.number}/reviews?per_page=100`),
              )
            : []
          emit(pullSignal(repo, pr, risk))
        }
        const runs = await api<{ workflow_runs: Parameters<typeof runSignal>[1][] }>(
          `repos/${repo}/actions/runs?branch=main&status=completed&per_page=10`,
        )
        for (const run of runs.workflow_runs.filter((r) => r.updated_at > last).reverse()) emit(runSignal(repo, run))
        const releases = await api<Parameters<typeof releaseSignal>[1][]>(`repos/${repo}/releases?per_page=5`)
        for (const release of releases.filter((r) => r.published_at > last).reverse())
          emit(releaseSignal(repo, release))
        seen[repo] = [pulls[0]?.updated_at, runs.workflow_runs[0]?.updated_at, releases[0]?.published_at, last]
          .filter(Boolean)
          .sort()
          .at(-1) as string
        await writeFile(cursorFile, JSON.stringify(seen))
      } catch (error) {
        console.error(`github-signals: ${repo}: ${error instanceof Error ? error.message : 'poll failed'}`)
      }
    }
    if (process.env.TIMELINE_GITHUB_ONCE) break
    await sleep(Number(process.env.TIMELINE_GITHUB_INTERVAL_SECONDS ?? 120) * 1000)
  }
}
