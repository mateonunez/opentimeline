/** Data an Ask job hands to the recap (ADR 0035). Everything is plain text, rendered as text, never as markup. */
export interface RecapScene {
  kicker: string
  title: string
  points: string[]
  tone?: 'done' | 'progress' | 'blocked' | 'next'
}
export interface RecapProps extends Record<string, unknown> {
  title: string
  subtitle?: string
  scenes: RecapScene[]
  footer?: string
}

export const RECAP_LIMITS = { scenes: 10, points: 5, title: 90, kicker: 40, point: 160, subtitle: 200, footer: 160 }
export const FPS = 30
export const OPEN = 96
export const CLOSE = 84
export const OVERLAP = 8
const TONES = ['done', 'progress', 'blocked', 'next']

/** Reading time: about 3.5 words a second after a short entrance, bounded so one scene never drags. */
export function sceneFrames(scene: RecapScene): number {
  const words = [scene.title, ...scene.points].join(' ').split(/\s+/).filter(Boolean).length
  return Math.min(390, Math.max(135, 60 + Math.round((words / 3.5) * FPS)))
}

export function recapTimeline(props: RecapProps) {
  let from = OPEN - OVERLAP
  const scenes = props.scenes.map((scene) => {
    const at = { scene, from, dur: sceneFrames(scene) }
    from += at.dur - OVERLAP
    return at
  })
  return { scenes, close: from, total: from + CLOSE }
}

/** Video chapters and transcript for the Timeline video block. */
export function recapChapters(props: RecapProps) {
  return recapTimeline(props).scenes.map(({ scene, from }) => ({
    at: Math.floor(from / FPS),
    title: `${scene.kicker}: ${scene.title}`.slice(0, 120),
  }))
}
export function recapTranscript(props: RecapProps): string {
  const lines = [props.title, props.subtitle ?? '']
  for (const s of props.scenes) lines.push('', `${s.kicker}: ${s.title}`, ...s.points.map((p) => `- ${p}`))
  if (props.footer) lines.push('', props.footer)
  return lines.join('\n').trim().slice(0, 8000)
}

/** One line of text: control characters and runs of whitespace collapse, and an overlong line is cut with "…". */
function line(value: unknown, max: number, name: string, optional = false): string | undefined {
  if (value === undefined && optional) return undefined
  if (typeof value !== 'string') throw new Error(`${name} must be text.`)
  const v = value
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!v) throw new Error(`${name} must not be empty.`)
  return v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v
}
const record = (value: unknown, name: string) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object.`)
  return value as Record<string, unknown>
}

/**
 * Checks untrusted job input and returns normalized props; throws with a safe message. Types must be right;
 * lengths and counts are cut to the limits and unknown fields are ignored, so a long summary still renders.
 */
export function validateRecap(input: unknown): RecapProps {
  const o = record(input, 'The recap')
  if (!Array.isArray(o.scenes) || !o.scenes.length) throw new Error('scenes must hold at least one scene.')
  const scenes = o.scenes.slice(0, RECAP_LIMITS.scenes).map((s: unknown, i: number): RecapScene => {
    const r = record(s, `Scene ${i + 1}`)
    if (!Array.isArray(r.points) || !r.points.length) throw new Error(`Scene ${i + 1} needs at least one point.`)
    return {
      kicker: line(r.kicker, RECAP_LIMITS.kicker, `Scene ${i + 1} kicker`)!,
      title: line(r.title, RECAP_LIMITS.title, `Scene ${i + 1} title`)!,
      points: r.points
        .slice(0, RECAP_LIMITS.points)
        .map((p, j) => line(p, RECAP_LIMITS.point, `Scene ${i + 1} point ${j + 1}`)!),
      ...(TONES.includes(r.tone as string) ? { tone: r.tone as RecapScene['tone'] } : {}),
    }
  })
  const subtitle = line(o.subtitle, RECAP_LIMITS.subtitle, 'subtitle', true)
  const footer = line(o.footer, RECAP_LIMITS.footer, 'footer', true)
  return {
    title: line(o.title, RECAP_LIMITS.title, 'title')!,
    ...(subtitle ? { subtitle } : {}),
    scenes,
    ...(footer ? { footer } : {}),
  }
}

/** The JSON Schema the model is asked to satisfy; validateRecap is the check that counts. */
export const recapSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'scenes'],
  properties: {
    title: { type: 'string', maxLength: RECAP_LIMITS.title, description: 'The recap title, under 60 characters.' },
    subtitle: {
      type: 'string',
      maxLength: RECAP_LIMITS.subtitle,
      description: 'Whose work it covers, the covered date, and who prepared it.',
    },
    footer: { type: 'string', maxLength: RECAP_LIMITS.footer },
    scenes: {
      type: 'array',
      minItems: 1,
      maxItems: RECAP_LIMITS.scenes,
      description: 'One scene per section or topic, in reading order; finish with blockers and next steps if any.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kicker', 'title', 'points'],
        properties: {
          kicker: {
            type: 'string',
            maxLength: RECAP_LIMITS.kicker,
            description: 'One to three words naming the section.',
          },
          title: {
            type: 'string',
            maxLength: RECAP_LIMITS.title,
            description: 'The headline of the section, under 60 characters.',
          },
          points: {
            type: 'array',
            minItems: 1,
            maxItems: RECAP_LIMITS.points,
            items: {
              type: 'string',
              maxLength: RECAP_LIMITS.point,
              description: 'One short line a viewer reads in three seconds, under 100 characters.',
            },
          },
          tone: { enum: TONES },
        },
      },
    },
  },
}
