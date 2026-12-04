import type { ContentBlock, Origin, TableBlock, TimelineEvent } from './schema.ts'

export const githubPullSystem = 'github-pull'

export function githubPullUrl(input: string) {
  const url = URL.parse(input.trim())
  if (url?.origin !== 'https://github.com' || url.username || url.password) return
  const match = url.pathname.match(/^\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})\/pull\/([1-9][0-9]{0,9})\/?$/i)
  if (!match) return
  const repository = `${match[1].toLowerCase()}/${match[2].toLowerCase()}`
  const number = Number(match[3])
  return { repository, number, url: `https://github.com/${repository}/pull/${number}` }
}

export type GitHubPullSnapshot = {
  origin: Origin
  table: TableBlock
  links: Extract<ContentBlock, { type: 'link' }>[]
}
export type GitHubPullPreview = { snapshot: GitHubPullSnapshot; previous: TimelineEvent | null; unchanged: boolean }
