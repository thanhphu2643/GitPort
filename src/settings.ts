import { useSyncExternalStore } from "react"

/** Settings kept on this computer. Each has a default and the values it may take. */
const CHOICES = {
  /** How long a notice stays, in seconds; 0 keeps it until it is closed. */
  noticeSeconds: [3, 5, 8, 15, 30, 0],
  /** Minutes between fetches in the background; 0 turns it off. */
  fetchMinutes: [1, 5, 10, 30, 0],
  /** The view a repo opens on; "auto" is Changes when there are any. */
  startView: ["commits", "changes", "auto"],
  timeStyle: ["relative", "date"],
  showBodies: [true, false],
  diffSize: ["small", "medium", "large"],
  motion: ["system", "on", "off"],
} as const

type Choices = typeof CHOICES
export type Settings = { -readonly [K in keyof Choices]: Choices[K][number] }
export const SETTING_CHOICES: { readonly [K in keyof Settings]: readonly Settings[K][] } = CHOICES

const DEFAULTS: Settings = {
  noticeSeconds: 5,
  fetchMinutes: 5,
  startView: "commits",
  timeStyle: "relative",
  showBodies: true,
  diffSize: "medium",
  motion: "system",
}

const KEY = "settings"
// Before there were settings, this one was kept alone.
const OLD_NOTICE = "notice-seconds"

function load(): Settings {
  let saved: Partial<Record<keyof Settings, unknown>> = {}
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}
  } catch { /* use the defaults */ }
  if (saved.noticeSeconds === undefined && localStorage.getItem(OLD_NOTICE)) saved.noticeSeconds = Number(localStorage.getItem(OLD_NOTICE))
  const settings = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    if ((CHOICES[key] as readonly unknown[]).includes(saved[key])) (settings as Record<string, unknown>)[key] = saved[key]
  }
  return settings
}

let current = load()
const listeners = new Set<() => void>()

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  current = { ...current, [key]: value }
  localStorage.setItem(KEY, JSON.stringify(current))
  listeners.forEach(l => l())
}

export const getSettings = () => current

export function useSettings(): Settings {
  return useSyncExternalStore(listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, getSettings)
}

/** Height of a line in a diff, for each text size. */
export const DIFF_LINE = { small: 18, medium: 20, large: 23 } as const
