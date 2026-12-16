import { useState } from "react"
import { git, type Repo, type RepoStatus } from "./api"
import { Item, MoreMenu } from "./CommitMenu"
import { WorkingDiff } from "./Diff"
import { FileList } from "./FileList"
import { useAction } from "./hooks"
import { Split } from "./Split"
import { useWideWindow } from "./layout"
import { hasCommandKey } from "./util"

// Unfinished messages survive switching views and repos.
const drafts = new Map<string, string>()

// The files left out survive switching views and repos, and restarts.
const EXCLUDED = "excluded-files"
const loadExcluded = (key: string): ReadonlySet<string> => {
  try {
    return new Set((JSON.parse(localStorage.getItem(EXCLUDED) ?? "{}") as Record<string, string[]>)[key] ?? [])
  } catch {
    return new Set()
  }
}
const saveExcluded = (key: string, paths: ReadonlySet<string>) => {
  let all: Record<string, string[]> = {}
  try {
    all = JSON.parse(localStorage.getItem(EXCLUDED) ?? "{}") as Record<string, string[]>
  } catch { /* start again */ }
  if (paths.size) all[key] = [...paths]
  else delete all[key]
  localStorage.setItem(EXCLUDED, JSON.stringify(all))
}

export function Changes({ repo, status }: { repo: Repo; status: RepoStatus }) {
  const { files } = status
  const draftKey = `${repo.host} ${repo.path}`
  // Remember what is left out, so files that appear later are included.
  const [excluded, setExcludedState] = useState(() => loadExcluded(draftKey))
  const setExcluded = (paths: ReadonlySet<string>) => {
    // Files that were committed, stashed or discarded need not be remembered.
    const present = new Set(files.map(f => f.path))
    const kept = new Set([...paths].filter(p => present.has(p)))
    saveExcluded(draftKey, kept)
    setExcludedState(kept)
  }
  const [selectedFile, setSelectedFile] = useState<string>()
  const [message, setMessageState] = useState(drafts.get(draftKey) ?? "")
  const setMessage = (text: string) => {
    drafts.set(draftKey, text)
    setMessageState(text)
  }
  const action = useAction(repo)
  useWideWindow(files.length > 0)

  if (!files.length) return <div className="empty">No changes in {repo.path}</div>

  const selected = files.find(p => p.path === selectedFile) ?? files[0]
  const included = files.filter(p => !excluded.has(p.path))
  const conflict = status.merging || files.some(p => p.kind === "U")

  const toggle = (file: string) => {
    const next = new Set(excluded)
    if (!next.delete(file)) next.add(file)
    setExcluded(next)
  }

  const commit = async () => {
    if (!message.trim() || !included.length || conflict || action.running) return
    try {
      await action.runAsync({ name: "Commit", run: () => git.commit(repo, message.trim(), included) })
      setMessage("")
    } catch {
      // Already shown. Keep the message.
    }
  }

  // With some files left out, only the files that are in.
  const all = included.length === files.length
  const chosen = all ? [] : included
  const count = `${included.length} ${all ? "" : "selected "}${included.length === 1 ? "file" : "files"}`
  const putAway = (name: string, run: typeof git.stash) => action.run({
    name,
    run: async () => {
      const { text, commit } = await run(repo, chosen)
      return { text, undo: () => git.unstash(repo, commit) }
    },
  })

  return (
    <Split path={selected.path} side={<>
        <div className="changes-head">
        <label className="select-all">
          <input
            type="checkbox"
            checked={included.length === files.length}
            ref={el => { if (el) el.indeterminate = included.length > 0 && included.length < files.length }}
            onChange={() => setExcluded(included.length === files.length ? new Set(files.map(p => p.path)) : new Set())}
          />
          {included.length} of {files.length} files
        </label>
        <MoreMenu label="More actions" disabled={action.running}>
          <Item icon="stash" disabled={!included.length} onClick={() => putAway(`Stash ${count}`, git.stash)}>{all ? "Stash all changes" : `Stash ${count}`}</Item>
          <Item icon="discard" danger disabled={!included.length} onClick={() => putAway(`Discard ${count}`, git.discard)}>{all ? "Discard all changes" : `Discard ${count}`}</Item>
        </MoreMenu>
        </div>
        <FileList
          files={files}
          selected={selected.path}
          onSelect={p => setSelectedFile(p.path)}
          arrowKeys
          before={p => (
            <input type="checkbox" aria-label={`Include ${p.path}`} checked={!excluded.has(p.path)} onChange={() => toggle(p.path)} />
          )}
        />
        <div className="commit-box">
          {conflict && <p className="error-text conflict">
            {status.merging ? "A merge, cherry-pick or revert is in progress. Finish it in an editor or terminal, or abort it." : "Some files have conflicts. Resolve them in an editor or terminal."}
            {status.merging && <button disabled={action.running} onClick={() => action.run({ name: "Abort", run: () => git.abort(repo) })}>Abort</button>}
          </p>}
          <textarea
            placeholder="Commit message"
            value={message}
            onChange={e => setMessage(e.target.value)}
            onKeyDown={e => e.key === "Enter" && hasCommandKey(e) && void commit()}
          />
          <button className="primary" disabled={!message.trim() || !included.length || conflict || action.running} onClick={() => void commit()}>
            {action.running ? "Working…" : `Commit ${included.length} ${included.length === 1 ? "file" : "files"} to ${status.branch ?? "detached HEAD"}`}
          </button>
        </div>
      </>}>
      <WorkingDiff repo={repo} file={selected} />
    </Split>
  )
}
