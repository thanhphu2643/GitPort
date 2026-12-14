import { useState } from "react"
import { git, type Repo, type RepoStatus } from "./api"
import { WorkingDiff } from "./Diff"
import { FileList } from "./FileList"
import { useAction } from "./hooks"
import { hasCommandKey } from "./util"

// Unfinished messages survive switching views and repos.
const drafts = new Map<string, string>()

export function Changes({ repo, status }: { repo: Repo; status: RepoStatus }) {
  const { files } = status
  // Remember what is left out, so files that appear later are included.
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set())
  const [selectedFile, setSelectedFile] = useState<string>()
  const draftKey = `${repo.host} ${repo.path}`
  const [message, setMessageState] = useState(drafts.get(draftKey) ?? "")
  const setMessage = (text: string) => {
    drafts.set(draftKey, text)
    setMessageState(text)
  }
  const action = useAction(repo)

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

  return (
    <div className="split">
      <div className="side">
        <label className="select-all">
          <input
            type="checkbox"
            checked={included.length === files.length}
            ref={el => { if (el) el.indeterminate = included.length > 0 && included.length < files.length }}
            onChange={() => setExcluded(included.length === files.length ? new Set(files.map(p => p.path)) : new Set())}
          />
          {included.length} of {files.length} files
        </label>
        <FileList
          files={files}
          selected={selected.path}
          onSelect={p => setSelectedFile(p.path)}
          before={p => (
            <input type="checkbox" aria-label={`Include ${p.path}`} checked={!excluded.has(p.path)} onChange={() => toggle(p.path)} />
          )}
        />
        <div className="commit-box">
          {conflict && <p className="error-text">A merge is in progress. Finish it in an editor or terminal.</p>}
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
      </div>
      <div className="main">
        <div className="path">{selected.path}</div>
        <WorkingDiff repo={repo} file={selected} />
      </div>
    </div>
  )
}
