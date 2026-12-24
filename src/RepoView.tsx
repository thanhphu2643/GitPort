import { motion } from "motion/react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { git, type Diverged, type Host, type Log, type Repo } from "./api"
import { Branches } from "./Branches"
import { Changes } from "./Changes"
import { Commits } from "./Commits"
import { DivergedDialog } from "./Dialogs"
import { useAction, useCommits, useStatus } from "./hooks"
import { Icon } from "./icons"
import { SPRING, reduceMotion } from "./motion"
import { Search } from "./Search"
import { getSettings, useSettings } from "./settings"
import { errorText, hasCommandKey, isMac } from "./util"

type View = "branches" | "changes" | "commits" | "search"
const TABS = ["changes", "commits", "search"] as const
// Left to right as in the toolbar: a new view comes in from the side it lies on.
const ORDER: View[] = ["branches", ...TABS]
const PAGE = 1000
const EMPTY: Log = { commits: [], refs: [] }

export function RepoView({ repo, host, repoMenu }: { repo: Repo; host: Host; repoMenu: ReactNode }) {
  const online = host.status.kind === "connected"
  const [view, setView] = useState<View>(() => getSettings().startView === "changes" ? "changes" : "commits")
  const viewRef = useRef(view)
  const side = Math.sign(ORDER.indexOf(view) - ORDER.indexOf(viewRef.current))
  const from = useRef(0)
  if (side) from.current = side
  viewRef.current = view
  const [count, setCount] = useState(PAGE)
  const [commitId, setCommitId] = useState<string>()
  const [searchText, setSearchText] = useState("")
  const [diverged, setDiverged] = useState<Diverged | null>(null)
  const status = useStatus(repo, online, true)
  const commits = useCommits(repo, count, status.data)
  const action = useAction(repo)
  const more = useCallback(() => setCount(c => c + PAGE), [])

  const pull = async () => {
    const { text, diverged } = await git.pull(repo)
    setDiverged(diverged)
    return diverged ? null : text
  }

  // Fetches in the background, unless something else is running then.
  const busy = useRef(false)
  busy.current = action.running
  const { run } = action
  const { fetchMinutes } = useSettings()
  useEffect(() => {
    if (!online || !fetchMinutes) return
    const timer = setInterval(() => {
      if (!busy.current) run({ name: "Fetch", run: () => git.fetch(repo), quiet: true })
    }, fetchMinutes * 60_000)
    return () => clearInterval(timer)
  }, [online, repo, run, fetchMinutes])

  // "Changes when there are any": decided once, when the first status arrives.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !status.data) return
    started.current = true
    if (getSettings().startView === "auto" && status.data.files.length) setView("changes")
  }, [status.data])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // ⌘F: to Search, with the box ready to type in; again there, it selects what is typed.
      if (hasCommandKey(e) && !e.shiftKey && e.key.toLowerCase() === "f" && !document.querySelector("[role=dialog]")) {
        e.preventDefault()
        setView("search")
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".content input[type=search]")?.select())
        return
      }
      const target = hasCommandKey(e) && !e.shiftKey && TABS[Number(e.key) - 1]
      if (target) {
        e.preventDefault()
        setView(target)
        return
      }
      // Esc leaves Changes and Search for the commits, as it closes a commit there.
      const from = viewRef.current
      if (e.key !== "Escape" || e.defaultPrevented || (from !== "changes" && from !== "search") || document.querySelector("[role=dialog], [role=menu]")) return
      // In the commit message it only leaves the field, so a draft is not left by accident. The search box is there to be left.
      const field = document.activeElement
      if (from === "changes" && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) field.blur()
      else setView("commits")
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
  const commitsReady = !!data && !!commits.data && (list.length > 0 || changes > 0)
  const keepCommits = useRef(false)
  if (view === "commits") keepCommits.current = true
  const showChanges = useCallback(() => setView("changes"), [])
  const showAuthor = useCallback((author: string) => { setSearchText(author); setView("search") }, [])

  // Coming back to the kept commits slides them in like any other view.
  const commitsView = useRef<HTMLDivElement>(null)
  // Before paint, so it does not flash in at full strength first.
  useLayoutEffect(() => {
    if (view === "commits" && commitsView.current && !reduceMotion()) {
      commitsView.current.animate(
        [{ opacity: 0, transform: `translateX(${from.current * 8}px)` }, { opacity: 1, transform: "none" }],
        { duration: 200, easing: "ease" },
      )
    }
  }, [view])

  return (
    <>
      <header className="toolbar" data-tauri-drag-region>
        <div className="crumbs" data-tauri-drag-region>
          {repoMenu}
          <span className="slash">/</span>
          <button className="crumb branch-button" data-tip="Branches" aria-pressed={view === "branches"} disabled={!data} onClick={() => setView(view === "branches" ? "commits" : "branches")}>
            <Icon name="branch" size={14} />
            <span>{!data ? "…" : data.branch ?? `detached at ${data.head?.slice(0, 7)}`}</span>
          </button>
        </div>
        <div className="tabs" role="tablist">
          {TABS.map((v, i) => (
            <button key={v} role="tab" aria-selected={view === v} className="tab" data-tip={`${isMac ? "⌘" : "Ctrl+"}${i + 1}${v === "search" ? `  or  ${isMac ? "⌘" : "Ctrl+"}F` : ""}`} onClick={() => setView(v)}>
              {view === v && <motion.span className="tab-pill" layoutId={`tab-pill ${repo.host} ${repo.path}`} transition={SPRING} />}
              <Icon name={v} size={15} />{v[0].toUpperCase() + v.slice(1)}
              {v === "changes" && changes > 0 && <em key={changes} className="pop">{changes}</em>}
            </button>
          ))}
        </div>
        <div className="actions">
          <button className={action.name === "Pull" ? "busy-down" : ""} disabled={blocked} onClick={() => action.run({ name: "Pull", run: pull })}>
            <Icon name="pull" size={15} />Pull{!!data?.behind && <em key={data.behind} className="pop">{data.behind}</em>}
          </button>
          <button className={action.name === "Push" ? "busy-up" : ""} disabled={blocked || detached} onClick={() => action.run({ name: "Push", run: () => git.push(repo) })}>
            <Icon name="push" size={15} />Push{!!data?.ahead && <em key={data.ahead} className="pop">{data.ahead}</em>}
          </button>
          <button className={action.name === "Fetch" ? "busy-spin" : ""} data-tip={fetchMinutes ? `Fetch from all remotes\nAlso runs by itself every ${fetchMinutes === 1 ? "minute" : `${fetchMinutes} minutes`}` : "Fetch from all remotes"} aria-label="Fetch" disabled={blocked} onClick={() => action.run({ name: "Fetch", run: () => git.fetch(repo) })}>
            <Icon name="fetch" size={15} />
          </button>
        </div>
        {action.running && <div className="progress" />}
      </header>
      {diverged && <DivergedDialog info={diverged} onClose={() => setDiverged(null)} onChoose={how => {
        setDiverged(null)
        action.run({ name: how === "merge" ? "Merge" : how === "rebase" ? "Rebase" : `Use ${diverged.upstream}`, run: () => git.reconcile(repo, how) })
      }} />}
      {!online && data && <div className="banner">Not connected. Showing what was loaded last.</div>}
      {/* Commits stays mounted and laid out once seen, so coming back to it costs nothing and keeps its place. */}
      {commitsReady && keepCommits.current && (
        <div ref={commitsView} className={`content kept ${view === "commits" ? "" : "away"}`} inert={view !== "commits"}>
          <Commits active={view === "commits"} repo={repo} status={data} commits={list} refs={refs} count={count} onMore={more}
            selected={commitId} onSelect={setCommitId} onShowChanges={showChanges} onShowAuthor={showAuthor} />
        </div>
      )}
      {(view !== "commits" || !commitsReady) && (
        <div className="content enter" key={data ? view : "none"} style={{ "--from": `${from.current * 8}px` } as CSSProperties}>
          {error && !data ? <div className="empty error-text">{errorText(error)}</div>
            : !data ? <div className="empty">{online ? "Loading…" : "Not connected"}</div>
            : view === "branches" ? <Branches repo={repo} status={data} blocked={blocked} />
            : view === "changes" ? <Changes repo={repo} status={data} />
            : commits.error && !commits.data ? <div className="empty error-text">{errorText(commits.error)}</div>
            : !commits.data ? <div className="empty">Loading commits…</div>
            : view === "search" ? <Search key={searchText} initial={searchText} repo={repo} commits={list} refs={refs} count={count} onOpen={id => { setCommitId(id); setView("commits") }} />
            : <div className="empty">No commits yet</div>}
        </div>
      )}
    </>
  )
}
