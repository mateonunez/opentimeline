/** Counts a visit's visible, active reading time and the furthest contribution seen; pure so it can be tested. */
export const readingMeter = { idleMs: 60_000, flushMs: 60_000, maxReportSeconds: 600, maxContributions: 50 } as const

export interface ReadingReport {
  dwellSeconds: number
  deepestSequence?: string
  opened?: true
  contributions?: { sequence: string; seconds: number }[]
}
const sequencePattern = /^[0-9]{1,19}$/
export function createReadingMeter(now = Date.now()) {
  let opened = true,
    seconds = 0,
    lastActive = now,
    deepest = 0n,
    reported = 0n
  // Seconds on screen per contribution, shared by everything visible in that second; remainders carry over.
  const shares = new Map<string, number>()
  return {
    /** Any scroll, key or pointer input marks the reader as present. */
    active(at = Date.now()) {
      lastActive = at
    },
    /** Called once a second: counts only while the page is visible and the reader was recently active. */
    tick(visible: boolean, at = Date.now(), onScreen: readonly string[] = []) {
      if (!visible || at - lastActive >= readingMeter.idleMs) return
      seconds++
      const shown = onScreen.filter((s) => sequencePattern.test(s))
      for (const s of shown) shares.set(s, (shares.get(s) ?? 0) + 1 / shown.length)
    },
    seen(sequence: string | undefined) {
      if (sequence && sequencePattern.test(sequence) && BigInt(sequence) > deepest) deepest = BigInt(sequence)
    },
    /** The delta since the previous report, or null when nothing changed. */
    take(): ReadingReport | null {
      if (!opened && !seconds && deepest <= reported) return null
      const contributions = [...shares]
        .filter(([, share]) => share >= 1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, readingMeter.maxContributions)
        .map(([sequence, share]) => {
          const whole = Math.floor(share)
          shares.set(sequence, share - whole)
          return { sequence, seconds: Math.min(whole, readingMeter.maxReportSeconds) }
        })
      const report: ReadingReport = {
        dwellSeconds: Math.min(seconds, readingMeter.maxReportSeconds),
        ...(deepest > reported ? { deepestSequence: String(deepest) } : {}),
        ...(opened ? { opened: true as const } : {}),
        ...(contributions.length ? { contributions } : {}),
      }
      opened = false
      seconds = 0
      reported = deepest
      return report
    },
  }
}
