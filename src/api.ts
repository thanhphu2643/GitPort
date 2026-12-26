import { invoke } from "@tauri-apps/api/core"

// The answers of gitport-core, see core/src.

export interface Commit {
  id: string
  parents: string[]
  author: string
  email: string
  /** Seconds since 1970. */
  time: number
  message: string
  stash?: string
}

export interface Ref {
  kind: "branch" | "remote" | "tag"
  /** A remote branch includes its remote: "origin/main". */
  name: string
  commit: string
}

export interface Log {
  commits: Commit[]
  refs: Ref[]
}

export interface ChangedFile {
  path: string
  oldPath: string | null
  /** M, A, D, R (renamed) or U (conflict). */
  kind: string
  /** Only in the working tree. */
  untracked?: boolean
}

export interface RepoStatus {
  /** null when HEAD is detached. */
  branch: string | null
  head: string | null
  upstream: string | null
  /** Commits to push and to pull. */
  ahead: number
  behind: number
  merging: boolean
  files: ChangedFile[]
  /** Changes when any ref moves. */
  refsKey: string
}

export interface Diff {
  binary: boolean
  truncated: boolean
  hunks: { title: string; oldStart: number; newStart: number; lines: string[] }[]
}

export interface Tip {
  name: string
  commit: string
  follows?: [remote: string, ref: string]
}

export interface Branch {
  /** Without the remote's name. */
  name: string
  local: Tip | null
  remote: Tip | null
  current: boolean
  /** A main branch, which cannot be deleted. */
  main: boolean
  /** It had a remote branch, which was deleted there. */
  gone: boolean
  /** Compared with the current commit; null if unknown. */
  ahead: number | null
  behind: number | null
  /** Compared with its own remote branch. */
  push: number
  pull: number
  time: number
}

/** Both sides have commits that the other does not. */
export interface Diverged {
  branch: string
  upstream: string
  /** Commits that only the branch or only its upstream has. */
  ahead: number
  behind: number
  /** How many of `ahead` the upstream has too, with another id. */
  copies: number
  /** The branch that "take" keeps the local version in. */
  backup: string
}

export interface FileMatch {
  commit: string
  files: string[]
}

export type Connection =
  | { kind: "offline" | "connecting" | "connected" }
  | { kind: "retrying" | "failed"; message: string }

export interface Host {
  id: string
  address: string
  repos: string[]
  status: Connection
  home: string
}

/** A repo on a host. Every request names both. */
export interface Repo {
  host: string
  path: string
}

export const LOCAL = "local"

export const api = {
  hosts: () => invoke<Host[]>("hosts"),
  connect: (id: string) => invoke<void>("connect", { id }),
  disconnect: (id: string) => invoke<void>("disconnect", { id }),
  addHost: (address: string) => invoke<string>("add_host", { address }),
  removeHost: (id: string) => invoke<void>("remove_host", { id }),
  setRepos: (id: string, repos: string[]) => invoke<void>("set_repos", { id, repos }),
  findRepos: (id: string, root: string) => ask<string[]>(id, { do: "find_repos", root }),
  /** These answer with the path of the new repo. */
  cloneRepo: (id: string, url: string, folder: string) => ask<string>(id, { do: "clone", url, folder }),
  createRepo: (id: string, path: string) => ask<string>(id, { do: "create", path }),
}

async function ask<T>(id: string, request: { do: string; [key: string]: unknown }): Promise<T> {
  return JSON.parse(await invoke<string>("ask", { id, request })) as T
}

const query = <T>(name: string) => (repo: Repo, options: object = {}) =>
  ask<T>(repo.host, { ...options, do: name, repo: repo.path })

const queries = {
  status: query<RepoStatus>("status"),
  log: query<Log>("log"),
  branches: query<Branch[]>("branches"),
  commitFiles: query<ChangedFile[]>("commit_files"),
  commitDiff: query<Diff>("commit_diff"),
  workingDiff: query<Diff>("working_diff"),
  findFiles: query<FileMatch[]>("find_files"),
}

/** `fresh` looks for untracked files now; otherwise the core may go by its last look, which is much faster in a large repo. */
export const loadStatus = (repo: Repo, fresh = false) => queries.status(repo, { fresh })
export const loadLog = (repo: Repo, limit: number) => queries.log(repo, { limit })
export const loadBranches = (repo: Repo) => queries.branches(repo)
export const loadCommitFiles = (repo: Repo, commit: string) => queries.commitFiles(repo, { commit })
export const loadCommitDiff = (repo: Repo, commit: string, file: ChangedFile) => queries.commitDiff(repo, { commit, file })
export const loadWorkingDiff = (repo: Repo, file: ChangedFile) => queries.workingDiff(repo, { file })
export const findFiles = (repo: Repo, text: string, limit: number) => queries.findFiles(repo, { text, limit })

/** These change the repo and return what git printed. */
export const git = {
  /** Commits exactly these files as they are on disk, whatever else is staged. */
  commit: (repo: Repo, message: string, files: ChangedFile[]) => query<string>("commit")(repo, { message, files }),
  switch: (repo: Repo, branch: string, create = false) => query<string>("switch")(repo, { branch, create }),
  /** Local branches only, merged or not. */
  deleteBranches: (repo: Repo, branches: Tip[]) => query<string>("delete_branches")(repo, { branches }),
  restoreBranches: (repo: Repo, branches: Tip[]) => query<string>("restore_branches")(repo, { branches }),
  pull: (repo: Repo) => query<{ text: string; diverged: Diverged | null }>("pull")(repo),
  /** After a pull that found both sides changed. "take" makes the branch the same as its upstream. */
  reconcile: (repo: Repo, how: "merge" | "rebase" | "take") => query<string>("reconcile")(repo, { how }),
  push: (repo: Repo) => query<string>("push")(repo),
  fetch: (repo: Repo) => query<string>("fetch")(repo),
  /** Changes in these files, or in all when none are given, untracked files too. `commit` brings them back with `unstash`. */
  stash: (repo: Repo, files: ChangedFile[] = []) => query<Stashed>("stash")(repo, { files }),
  discard: (repo: Repo, files: ChangedFile[] = []) => query<Stashed>("discard")(repo, { files }),
  unstash: (repo: Repo, commit: string) => query<string>("unstash")(repo, { commit }),
  createBranch: (repo: Repo, name: string, commit: string, switchTo: boolean) => query<string>("create_branch")(repo, { name, commit, switch: switchTo }),
  /** Annotated when there is a message. */
  createTag: (repo: Repo, name: string, commit: string, message: string) => query<string>("create_tag")(repo, { name, commit, message }),
  cherryPick: (repo: Repo, commit: string) => query<string>("cherry_pick")(repo, { commit }),
  revert: (repo: Repo, commit: string) => query<string>("revert")(repo, { commit }),
  reset: (repo: Repo, commit: string, mode: ResetMode) => query<string>("reset")(repo, { commit, mode }),
  reword: (repo: Repo, message: string) => query<string>("reword")(repo, { message }),
  detach: (repo: Repo, commit: string) => query<string>("detach")(repo, { commit }),
  applyStash: (repo: Repo, commit: string) => query<string>("apply_stash")(repo, { commit }),
  dropStash: (repo: Repo, commit: string) => query<string>("drop_stash")(repo, { commit }),
  restoreStash: (repo: Repo, commit: string, message: string) => query<string>("restore_stash")(repo, { commit, message }),
  /** Stops a merge, cherry-pick or revert that stopped at a conflict. */
  abort: (repo: Repo) => query<string>("abort")(repo),
}

export type ResetMode = "soft" | "mixed" | "hard"

export interface Stashed {
  text: string
  commit: string
}
