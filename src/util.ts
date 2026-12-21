import type { Repo } from "./api"

const PALETTE = ["#f2c062", "#a98bff", "#ec7fe2", "#64c3f0", "#86dc86", "#ff9170", "#5fd8c0", "#d3a8ff", "#e8d066", "#ff96b2"]

export function colorFor(text: string): string {
  let hash = 0
  for (const c of text) hash = (hash * 31 + c.codePointAt(0)!) | 0
  return PALETTE[Math.abs(hash) % PALETTE.length]
}

/** A pastel version of a colour, for surfaces with dark text on them. */
export function pastel(hex: string): string {
  const channel = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.65 + 255 * 0.35)
  return `rgb(${channel(1)} ${channel(3)} ${channel(5)})`
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words
  return picked.map(w => [...w][0].toUpperCase()).join("") || "?"
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "always" })
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_536_000], ["month", 2_592_000], ["day", 86_400], ["hour", 3_600], ["minute", 60],
]

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })

/** "3 hours ago", or the date itself. */
export function timeText(ms: number, style: "relative" | "date"): string {
  return style === "date" ? dateFormat.format(ms) : timeAgo(ms)
}

export function timeAgo(ms: number, now = Date.now()): string {
  const seconds = (now - ms) / 1000
  const unit = UNITS.find(([, size]) => seconds >= size)
  return unit ? relative.format(-Math.floor(seconds / unit[1]), unit[0]) : "just now"
}

export const isMac = navigator.platform.startsWith("Mac")

/** ⌘ on a Mac, Ctrl elsewhere, without other modifiers that change the meaning. */
export const hasCommandKey = (e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean }) =>
  !e.altKey && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

export const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

/** Writes the home directory as ~. */
export const shortPath = (path: string, home: string) =>
  home && path.startsWith(home) && /^[\\/]/.test(path.slice(home.length)) ? `~${path.slice(home.length)}` : path

export const sameRepo = (a: Repo | null, b: Repo | null) => a?.host === b?.host && a?.path === b?.path

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Files per kind, most frequent first. */
export function countKinds(files: { kind: string }[]): [string, number][] {
  const counts = new Map<string, number>()
  for (const { kind } of files) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}

const TAB = 4 // also in style.css

/** How many columns a line takes on screen: tabs go to the next stop, wide letters take two. */
export function columns(text: string): number {
  let col = 0
  for (const ch of text) {
    if (ch === "\t") col += TAB - (col % TAB)
    else col += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u.test(ch) ? 2 : 1
  }
  return col
}
