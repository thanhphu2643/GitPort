import { useSyncExternalStore } from "react"
import type { Repo } from "./api"

// Unfinished commit messages survive switching views and repos.
const drafts = new Map<string, string>()
const listeners = new Set<() => void>()

export const draftKey = (repo: Repo) => `${repo.host} ${repo.path}`
export const getDraft = (key: string) => drafts.get(key) ?? ""
export function setDraft(key: string, text: string) {
  drafts.set(key, text)
  listeners.forEach(l => l())
}
export function useDraft(key: string) {
  return useSyncExternalStore(l => (listeners.add(l), () => void listeners.delete(l)), () => getDraft(key))
}
