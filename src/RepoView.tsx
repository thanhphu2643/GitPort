import { useCallback, useEffect, useState } from "react"
import { git, type Host, type Log, type Ref, type Repo, type RepoStatus } from "./api"
import { Changes } from "./Changes"
import { Commits } from "./Commits"
import { useAction, useCommits, useStatus } from "./hooks"
import { Icon } from "./icons"
import { Search } from "./Search"
import { baseName, errorText } from "./util"

type View = "changes" | "commits" | "search"
const VIEWS: View[] = ["changes", "commits", "search"]
const PAGE = 1000
const EMPTY: Log = { commits: [], refs: [] }

export function RepoView({ repo, host }: { repo: Repo; host: Host }) {
  const online = host.status.kind === "connected"
  const [view, setView] = useState<View>("commits")
  const [count, setCount] = useState(PAGE)
  const [commitId, setCommitId] = useState<string>()
  const status = useStatus(repo, online, true)
  const commits = useCommits(repo, count, status.data)
  const action = useAction(repo)
  const more = useCallback(() => setCount(c => c + PAGE), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.metaKey && !e.shiftKey && !e.altKey && VIEWS[Number(e.key) - 1]
      if (target) {
        e.preventDefault()
        setView(target)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const data = status.data
  const { commits: list, refs } = commits.data ?? EMPTY
  const error = status.error ?? commits.error
  const changes = data?.files.length ?? 0
  const detached = data?.branch === null
  const blocked = !online || !data || action.running

  return (
    <>
      <header className="toolbar" data-tauri-drag-region>
        <div className="tool-group">
          <div className="tool text"><b>{baseName(repo.path)}</b><span>Repo</span></div>
          <BranchMenu repo={repo} status={data} refs={refs} disabled={blocked} />
        </div>
        <div className="tool-group views">
          <div className="indicator" style={{ transform: `translateX(${VIEWS.indexOf(view) * 100}%)` }} />
          {VIEWS.map((v, i) => (
            <button key={v} className={`tool ${view === v ? "active" : ""}`} title={`⌘${i + 1}`} onClick={() => setView(v)}>
              <Icon name={v} size={24} />
              {v === "changes" && changes > 0 && <em key={changes}>{changes}</em>}
              <span>{v[0].toUpperCase() + v.slice(1)}</span>
            </button>
          ))}
        </div>
        <div className="tool-group">
          <button className={`tool ${action.name === "Pull" ? "busy-down" : ""}`} disabled={blocked} onClick={() => action.run({ name: "Pull", run: () => git.pull(repo) })}>
            <Icon name="pull" size={24} />{!!data?.behind && <em key={data.behind}>{data.behind}</em>}<span>Pull</span>
          </button>
          <button className={`tool ${action.name === "Push" ? "busy-up" : ""}`} disabled={blocked || detached} onClick={() => action.run({ name: "Push", run: () => git.push(repo) })}>
            <Icon name="push" size={24} />{!!data?.ahead && <em key={data.ahead}>{data.ahead}</em>}<span>Push</span>
          </button>
          <button className={`tool ${action.name === "Fetch" ? "busy-spin" : ""}`} disabled={blocked} onClick={() => action.run({ name: "Fetch", run: () => git.fetch(repo) })}>
            <Icon name="fetch" size={24} /><span>Fetch</span>
          </button>
        </div>
        {action.running && <div className="progress" />}
      </header>
      {!online && data && <div className="banner">Not connected. Showing what was loaded last.</div>}
      <div className="content" key={data ? view : "none"}>
        {error && !data ? <div className="empty error-text">{errorText(error)}</div>
          : !data ? <div className="empty">{online ? "Loading…" : "Not connected"}</div>
          : view === "changes" ? <Changes repo={repo} status={data} />
          : commits.error && !commits.data ? <div className="empty error-text">{errorText(commits.error)}</div>
          : !commits.data ? <div className="empty">Loading commits…</div>
          : view === "search" ? <Search repo={repo} commits={list} refs={refs} count={count} onOpen={id => { setCommitId(id); setView("commits") }} />
          : <Commits repo={repo} status={data} commits={list} refs={refs} count={count} onMore={more}
              selected={commitId} onSelect={setCommitId} onShowChanges={() => setView("changes")} />}
      </div>
    </>
  )
}

function BranchMenu({ repo, status, refs, disabled }: { repo: Repo; status?: RepoStatus; refs: Ref[]; disabled: boolean }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const action = useAction(repo)

  const local = new Set(refs.filter(r => r.kind === "branch").map(r => r.name))
  // git switch makes a local branch from a remote one when given the name without the remote.
  const remote = refs.filter(r => r.kind === "remote").map(r => r.name.slice(r.name.indexOf("/") + 1))
  const names = [...new Set([...local, ...remote])]
  const current = status?.branch
  const shown = names.filter(n => n.toLowerCase().includes(text.trim().toLowerCase()))
  const close = () => { setOpen(false); setText("") }
  const go = (name: string, branch: string, create = false) => {
    close()
    action.run({ name, run: () => git.switch(repo, branch, create) })
  }

  return (
    <div className="branch">
      <button className="tool text" disabled={disabled} onClick={() => setOpen(true)}>
        <b>{!status ? "…" : current ?? `detached at ${status.head?.slice(0, 7)}`}</b><span>Branch</span>
      </button>
      {open && <>
        <div className="backdrop" onClick={close} />
        <div className="menu branch-menu" onKeyDown={e => e.key === "Escape" && close()}>
          <input autoFocus spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="Find or create a branch" value={text} onChange={e => setText(e.target.value)} />
          <div className="branch-list">
            {shown.map(n => (
              <button key={n} disabled={n === current} onClick={() => go(`Switch to ${n}`, n)}>
                {n === current && <Icon name="check" size={13} />}{n}{!local.has(n) && <small> remote</small>}
              </button>
            ))}
          </div>
          {text.trim() && !names.includes(text.trim()) && (
            <button onClick={() => go(`Create ${text.trim()}`, text.trim(), true)}>Create branch “{text.trim()}”</button>
          )}
        </div>
      </>}
    </div>
  )
}
