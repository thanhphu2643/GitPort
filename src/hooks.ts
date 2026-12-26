import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { listen } from "@tauri-apps/api/event"
import { createContext, useContext, useEffect, useState } from "react"
import { api, loadLog, loadStatus, type Host, type Repo, type RepoStatus } from "./api"
import { errorText } from "./util"

export interface Toast {
  id: number
  text: string
  error: boolean
  undo?: () => void
}

/** What git printed, with a way back that is only known once the action ran. */
export interface Done {
  text: string
  undo: () => Promise<string>
}

export interface Action {
  name: string
  /** Resolves to what git printed, or to null if there is nothing to report. */
  run: () => Promise<string | null | Done>
  undo?: () => Promise<string>
  /** Runs in the background: no toast, not even when it fails. */
  quiet?: boolean
}

export const ToastContext = createContext<(text: string, error?: boolean, undo?: () => void) => void>(() => {})
export const useToast = () => useContext(ToastContext)

/** The list of computers with their repos and connection status, pushed by the backend. */
export function useHosts(): Host[] {
  const [hosts, setHosts] = useState<Host[]>([])
  const client = useQueryClient()

  useEffect(() => {
    const connected = new Set<string>()
    const update = (next: Host[]) => {
      for (const host of next) {
        if (host.status.kind !== "connected") connected.delete(host.id)
        else if (!connected.has(host.id)) {
          connected.add(host.id)
          // Anything may have changed while we were away.
          void client.invalidateQueries({ queryKey: [host.id] })
        }
      }
      setHosts(next)
    }
    const stop = listen<Host[]>("hosts", e => update(e.payload))
    void stop.then(() => api.hosts()).then(update)
    return () => void stop.then(f => f())
  }, [client])

  return hosts
}

export const repoKey = (repo: Repo) => [repo.host, repo.path]

// Coming back to the window, the first status of each repo looks for new files at once: they were
// probably made in the editor just now. The polls after it leave that to the core's own pace.
const looked = new Set<string>()
window.addEventListener("focus", () => looked.clear())

export function useStatus(repo: Repo, enabled: boolean, active: boolean) {
  return useQuery({
    queryKey: [...repoKey(repo), "status"],
    queryFn: () => {
      const key = repoKey(repo).join("\n")
      const fresh = !looked.has(key)
      looked.add(key)
      return loadStatus(repo, fresh)
    },
    enabled,
    refetchInterval: active ? 3_000 : 30_000,
    refetchOnWindowFocus: "always",
  })
}

export function useCommits(repo: Repo, count: number, status: RepoStatus | undefined) {
  return useQuery({
    // Loads again as soon as the status shows that HEAD or any ref moved.
    queryKey: [...repoKey(repo), "log", count, status?.head, status?.refsKey],
    queryFn: () => loadLog(repo, count),
    enabled: !!status,
    placeholderData: previous => previous,
  })
}

/** Runs one git action at a time per repo, then refreshes everything about the repo. */
export function useAction(repo: Repo) {
  const client = useQueryClient()
  const toast = useToast()
  const key = [...repoKey(repo), "action"]
  const running = useIsMutating({ mutationKey: key }) > 0
  const { mutate, mutateAsync, variables } = useMutation({
    mutationKey: key,
    mutationFn: (action: Action) => action.run(),
    onSuccess: (result, { name, undo, quiet }) => {
      if (result === null || quiet) return
      const output = typeof result === "string" ? result : result.text
      const back = typeof result === "string" ? undo : result.undo
      toast(output ? `${name}\n${output}` : `${name}: done`, false, back && (() => mutate({ name: `Undo “${name}”`, run: back })))
    },
    onError: (e, { name, quiet }) => !quiet && toast(`${name} failed\n${errorText(e)}`, true),
    onSettled: () => client.invalidateQueries({ queryKey: repoKey(repo) }),
  })
  return { run: mutate, runAsync: mutateAsync, running, name: running ? variables?.name : undefined }
}
