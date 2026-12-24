import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useVirtualizer } from "@tanstack/react-virtual"
import { AnimatePresence, motion } from "motion/react"
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { loadCommitFiles, type Commit, type Ref, type Repo, type RepoStatus } from "./api"
import { ChangesMenu, CommitMenu } from "./CommitMenu"
import { CommitDiff } from "./Diff"
import { FileList } from "./FileList"
import { layoutGraph, type GraphRow } from "./graph"
import { repoKey, useToast } from "./hooks"
import { Icon } from "./icons"
import { useWideWindow } from "./layout"
import { CLOSE, EASE, OPEN, reduceMotion } from "./motion"
import { Split } from "./Split"
import { useSettings } from "./settings"
import { colorFor, countKinds, errorText, initials, pastel, timeText } from "./util"

const ROW = 36
const CARD = 420 // the most; less when the content is short
const CARD_SPACE = 40 // around the content of a card: margins, border and padding
const LANE = 14
const MAX_LANES = 12
const ANIMATION = 220 // --open in style.css
const OPEN_MS = 220
const CLOSE_MS = 140
const GAP = 8 // above and below a card

export function Avatar({ name }: { name: string }) {
  return <span className="avatar" style={{ background: pastel(colorFor(name)) }} data-tip={name}>{initials(name)}</span>
}

interface Label {
  name: string
  color: string
  head: boolean
}

/** One label per branch: a local branch and its remote copy on the same commit are one. */
function labelsFor(refs: Ref[], head: string | null): Label[] {
  const local = new Set(refs.filter(r => r.kind === "branch").map(r => r.name))
  const shortName = (r: Ref) => (r.kind === "remote" ? r.name.slice(r.name.indexOf("/") + 1) : r.name)
  return refs
    .filter(r => r.kind !== "remote" || !local.has(shortName(r)))
    .map(r => ({ name: r.name, color: colorFor(shortName(r)), head: r.kind === "branch" && r.name === head }))
    .sort((a, b) => Number(b.head) - Number(a.head))
}

function Labels({ labels }: { labels: Label[] }) {
  if (!labels.length) return null
  return (
    <span className="labels" data-tip={labels.map(l => l.name).join("\n")}>
      <span className="label" style={{ "--color": labels[0].color } as CSSProperties}>
        {labels[0].head && <Icon name="check" size={13} />}
        <span className="label-name">{labels[0].name}</span>
      </span>
      {labels.length > 1 && <span className="label" style={{ "--color": labels[0].color } as CSSProperties}>+{labels.length - 1}</span>}
    </span>
  )
}

interface RowHandlers {
  toggle: (id: string) => void
  collapse: () => void
  prefetch: (id: string) => void
  showAuthor: (author: string) => void
  file: (path: string) => void
  height: (height: number) => void
}

const NO_REFS: Ref[] = []

const CommitRow = memo(function CommitRow({ commit: c, graphRow, lanes, refs = NO_REFS, top, start, size, open, closing, fresh, repo, status, timeStyle, showBodies, on }: {
  commit: Commit
  graphRow: GraphRow
  lanes: number
  refs?: Ref[]
  top: boolean
  start: number
  size: number
  open: boolean
  closing: boolean
  fresh: boolean
  repo: Repo
  status: RepoStatus
  timeStyle: "relative" | "date"
  showBodies: boolean
  on: RowHandlers
}) {
  const [subject, ...rest] = c.message.split("\n")
  const body = rest.join(" ").trim()
  return (
    <div className={`commit-row ${open ? "open" : ""} ${fresh ? "fresh" : ""}`} style={{ transform: `translateY(${start}px)`, height: size }}
      onClick={e => !(e.target as Element).closest(".cell") && on.collapse()}>
      <Graph row={graphRow} lanes={lanes} />
      <div className="cell">
        <div className="summary" onClick={() => on.toggle(c.id)} onPointerEnter={() => on.prefetch(c.id)}>
          {/* The toolbar names the current branch; say where it is only if that is not the top. */}
          <Labels labels={labelsFor(refs, status.branch).filter(l => !l.head || !top)} />
          <span className="message">{c.stash && <i>stash </i>}{subject}{showBodies && <small>{body.replace(/\s+/g, " ")}</small>}</span>
          {/* Clicks in the menu and its dialogs must not open or close the commit. */}
          <span className="row-menu" onClick={e => e.stopPropagation()}>
            <CommitMenu repo={repo} commit={c} status={status} onShowAuthor={on.showAuthor} />
          </span>
          <Avatar name={c.author} />
          <span className="time" data-tip={new Date(c.time * 1000).toLocaleString()}>{timeText(c.time * 1000, timeStyle)}</span>
        </div>
        {(open || closing) && (
          <CommitCard repo={repo} status={status} onShowAuthor={on.showAuthor} commit={c} leaving={!open} onClose={() => on.toggle(c.id)} onFile={on.file} onHeight={on.height} />
        )}
      </div>
      {/* Like the space beside the card: a click there folds the open commit. */}
      <span className="gutter" data-tip={open ? "Collapse (Esc)" : undefined}>{open && <Icon name="chevron" size={16} />}</span>
    </div>
  )
})

const laneX = (lane: number) => lane * LANE + 9

function Graph({ row, lanes }: { row: GraphRow; lanes: number }) {
  const mid = ROW / 2
  // Lines that change lane bend, others are straight.
  const path = (from: number, y1: number, to: number, y2: number) =>
    from === to
      ? `M${laneX(from)} ${y1}V${y2}`
      : `M${laneX(from)} ${y1}C${laneX(from)} ${(y1 + y2) / 2} ${laneX(to)} ${(y1 + y2) / 2} ${laneX(to)} ${y2}`
  const width = lanes * LANE + 6
  return (
    <span className="graph" style={{ width }}>
      <svg width={width} height={ROW}>
        {row.top.map((l, i) => <path key={`t${i}`} d={path(l.from, 0, l.to, mid)} stroke={l.color} />)}
        {row.bottom.map((l, i) => <path key={`b${i}`} d={path(l.from, mid, l.to, ROW)} stroke={l.color} />)}
        <circle cx={laneX(row.lane)} cy={mid} r={4.5} fill={row.color} />
      </svg>
      {/* Continues the lines beside an open card; it has no height otherwise. */}
      <svg className="graph-tail" width={width}>
        {row.bottom.map((l, i) => <line key={i} x1={laneX(l.to)} x2={laneX(l.to)} y1="0" y2="100%" stroke={l.color} />)}
      </svg>
    </span>
  )
}

export function Commits({ active, repo, status, commits, refs, count, onMore, selected, onSelect, onShowChanges, onShowAuthor }: {
  /** It stays mounted behind the other views, so it keeps its place; then it must not take keys. */
  active: boolean
  repo: Repo
  status: RepoStatus
  commits: Commit[]
  refs: Ref[]
  count: number
  onMore: () => void
  selected?: string
  onSelect: (id?: string) => void
  onShowChanges: () => void
  onShowAuthor: (author: string) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const graph = useMemo(() => layoutGraph(commits, c => colorFor(c.author)), [commits])
  const refsOf = useMemo(() => {
    const map = new Map<string, Ref[]>()
    for (const r of refs) map.set(r.commit, [...(map.get(r.commit) ?? []), r])
    return map
  }, [refs])
  const lanes = Math.min(graph.lanes, MAX_LANES)
  const { files } = status
  const { timeStyle, showBodies } = useSettings()
  const first = files.length ? 1 : 0
  const [file, setFile] = useState<string>()
  const [cardHeight, setCardHeight] = useState(CARD)

  const selectedRow = selected ? commits.findIndex(c => c.id === selected) : -1
  const openIndex = selectedRow === -1 ? -1 : selectedRow + first

  // Keeps the card that is closing on screen until it has folded up.
  const [closing, setClosing] = useState<string>()
  const previous = useRef(selected)
  useEffect(() => {
    const before = previous.current
    previous.current = selected
    if (!before || before === selected) return
    setClosing(before)
    const timer = setTimeout(() => setClosing(undefined), ANIMATION)
    return () => clearTimeout(timer)
  }, [selected])

  // While rows slide under a still pointer, WebKit keeps the hover on the old row and moves it late,
  // so hover looks and prefetching wait until they have settled.
  const moving = useRef(false)
  useLayoutEffect(() => {
    const list = scroller.current
    if (!list || previous.current === undefined && !selected) return
    moving.current = true
    list.classList.add("moving")
    const timer = setTimeout(() => {
      moving.current = false
      list.classList.remove("moving")
    }, ANIMATION + 60)
    return () => clearTimeout(timer)
  }, [selected])

  // Commits that arrive later fade in. Scrolling must not replay that, so remember all.
  const known = useRef<Set<string>>(undefined)
  const fresh = useMemo(() => {
    const seen = known.current
    const added = new Set(seen ? commits.slice(0, 50).filter(c => !seen.has(c.id)).map(c => c.id) : [])
    return added
  }, [commits])
  useEffect(() => {
    known.current = new Set(commits.map(c => c.id))
  }, [commits])

  const virtual = useVirtualizer({
    count: commits.length + first,
    getScrollElement: () => scroller.current,
    estimateSize: i => (i === openIndex ? cardHeight : ROW),
    // Enough for the rows that slide in or out of view when a card opens or closes.
    overscan: 14,
    paddingStart: 14,
    paddingEnd: 14,
  })

  const mounted = useRef(false)
  useLayoutEffect(() => {
    virtual.measure()
    if (openIndex !== -1) {
      virtual.scrollToIndex(openIndex, { align: mounted.current ? "auto" : "center", behavior: mounted.current ? "smooth" : "auto" })
    }
    mounted.current = true
    // Only when a card opens or closes, not when new commits move it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])
  useLayoutEffect(() => {
    virtual.measure()
    // The card got its real height: keep all of it in view.
    if (openIndex !== -1) virtual.scrollToIndex(openIndex, { align: "auto", behavior: "smooth" })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardHeight])
  useLayoutEffect(() => virtual.measure(), [virtual, openIndex])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active || e.key !== "Escape" || !selected || document.querySelector("[role=dialog], [role=menu]")) return
      if (file) setFile(undefined)
      else onSelect(undefined)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [active, file, selected, onSelect])

  useWideWindow(active && !!file && selectedRow !== -1)

  const items = virtual.getVirtualItems()
  const last = items[items.length - 1]?.index ?? 0
  const hasMore = commits.length >= count

  useEffect(() => {
    if (hasMore && last >= commits.length - 50) onMore()
  }, [hasMore, last, commits.length, onMore])

  // Load the files of a commit as the pointer reaches it, so its card opens at its full height in one move.
  const client = useQueryClient()
  const prefetch = (id: string) => {
    if (moving.current) return
    void client.prefetchQuery({ queryKey: filesKey(repo, id), queryFn: () => loadCommitFiles(repo, id), staleTime: 60_000 })
  }

  const toggle = (id: string) => {
    setFile(undefined)
    onSelect(id === selected ? undefined : id)
  }
  const commit = commits[selectedRow]
  const collapse = () => {
    if (!selected) return
    setFile(undefined)
    onSelect(undefined)
  }

  // Rows get the same handlers on every render, so a row draws again only when it changes.
  const latest = useRef({ toggle, collapse, prefetch, onShowAuthor })
  latest.current = { toggle, collapse, prefetch, onShowAuthor }
  const handlers = useMemo<RowHandlers>(() => ({
    toggle: id => latest.current.toggle(id),
    collapse: () => latest.current.collapse(),
    prefetch: id => latest.current.prefetch(id),
    showAuthor: author => latest.current.onShowAuthor(author),
    file: setFile,
    height: setCardHeight,
  }), [])

  return (
    <div className="commits">
      {/* Rows close faster than they open. */}
      <div className={`commit-list ${file && commit ? "behind" : ""} ${selected ? "" : "folding"}`} ref={scroller}>
        <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
          {items.map(item => {
            const style = { transform: `translateY(${item.start}px)`, height: item.size }
            const i = item.index - first
            if (i < 0) {
              return (
                <div key="wip" className="commit-row" style={style} onClick={e => (e.target as Element).closest(".cell") ? onShowChanges() : collapse()}>
                  <span className="graph" style={{ width: lanes * LANE + 6 }}><span className="wip-dot" /></span>
                  <div className="cell">
                    <div className="summary">
                      <span className="message">{files.length} changed {files.length === 1 ? "file" : "files"}</span>
                      <span className="counts">
                        {countKinds(files).map(([kind, n]) => <span key={kind}>{n}<b className={`type-${kind}`}>{kind}</b></span>)}
                      </span>
                      <span className="row-menu" onClick={e => e.stopPropagation()}>
                        <ChangesMenu repo={repo} count={files.length} />
                      </span>
                    </div>
                  </div>
                  <span className="gutter" />
                </div>
              )
            }
            const c = commits[i]
            return (
              <CommitRow key={c.id} commit={c} graphRow={graph.rows[i]} lanes={lanes} refs={refsOf.get(c.id)} top={i === 0}
                start={item.start} size={item.size} open={c.id === selected} closing={c.id === closing} fresh={fresh.has(c.id)}
                repo={repo} status={status} timeStyle={timeStyle} showBodies={showBodies} on={handlers} />
            )
          })}
        </div>
      </div>
      <AnimatePresence>{file && commit && (
        <CommitFiles key="files" active={active} repo={repo} status={status} onShowAuthor={onShowAuthor} commit={commit} file={file} onFile={setFile} onClose={() => setFile(undefined)} />
      )}</AnimatePresence>
    </div>
  )
}

const filesKey = (repo: Repo, id: string) => [...repoKey(repo), "commit-files", id]

function useFiles(repo: Repo, commit: Commit) {
  return useQuery({
    queryKey: filesKey(repo, commit.id),
    queryFn: () => loadCommitFiles(repo, commit.id),
  })
}

function CommitHeader({ commit }: { commit: Commit }) {
  const toast = useToast()
  return (
    <p className="meta">
      <Avatar name={commit.author} />
      <span>
        {new Date(commit.time * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} by <b data-tip={commit.email}>{commit.author}</b>
      </span>
      <button className="sha" data-tip="Copy the full hash" onClick={() => {
        void navigator.clipboard.writeText(commit.id).then(() => toast("Hash copied"))
      }}>{commit.id.slice(0, 7)}</button>
    </p>
  )
}

function CommitCard({ repo, status, onShowAuthor, commit, leaving, onClose, onFile, onHeight }: {
  repo: Repo
  status: RepoStatus
  onShowAuthor: (author: string) => void
  commit: Commit
  leaving: boolean
  onClose: () => void
  onFile: (path: string) => void
  onHeight: (height: number) => void
}) {
  const { data: files, error } = useFiles(repo, commit)
  const head = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLDivElement>(null)
  // The card takes its full size at once; only its background grows, which needs no layout.
  const [height, setHeight] = useState(CARD)
  useLayoutEffect(() => {
    if (leaving) return
    const measure = () => {
      const next = Math.min(CARD, head.current!.offsetHeight + body.current!.offsetHeight + CARD_SPACE)
      setHeight(next)
      onHeight(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(head.current!)
    observer.observe(body.current!)
    return () => observer.disconnect()
  }, [leaving, onHeight])
  const size = height - GAP * 2
  const shown = useRef(ROW - GAP * 2)
  useLayoutEffect(() => {
    const target = leaving ? ROW - GAP * 2 : size
    const from = shown.current
    shown.current = target
    if (from === target || reduceMotion()) return
    back.current?.animate(
      // A closing card also fades, so its edge does not linger over the rows sliding up.
      [{ transform: `scaleY(${from / size})`, opacity: 1 }, { transform: `scaleY(${target / size})`, opacity: leaving ? 0 : 1 }],
      { duration: leaving ? CLOSE_MS : OPEN_MS, easing: `cubic-bezier(${EASE.join(",")})`, fill: "forwards" },
    )
  }, [size, leaving])
  return (
    <div className="card" style={{ height: size }} inert={leaving}>
      <div ref={back} className="card-back" />
      <motion.div className="card-body"
        initial={{ opacity: 0, y: -4 }}
        animate={leaving ? { opacity: 0, transition: { duration: 0.08 } } : { opacity: 1, y: 0, transition: { ...OPEN, delay: 0.04 } }}>
        <div className="card-buttons">
          <CommitMenu repo={repo} commit={commit} status={status} onShowAuthor={onShowAuthor} />
          {!!files?.length && <button className="icon" data-tip="Show the changes" aria-label="Show the changes" onClick={() => onFile(files[0].path)}><Icon name="expand" size={16} /></button>}
          <button className="icon" data-tip="Close (Esc)" aria-label="Close" onClick={onClose}><Icon name="close" size={16} /></button>
        </div>
        <div ref={head} className="card-head"><CommitHeader commit={commit} /></div>
        <div className="card-scroll"><div ref={body} className="card-content">
          <pre>{commit.message.trim()}</pre>
          {error && <p className="error-text">{errorText(error)}</p>}
          {!files && !error && <p className="hint">Loading files…</p>}
          {files?.length === 0 && <p className="hint">This commit changes no files</p>}
          {files && <FileList files={files} onSelect={f => onFile(f.path)} />}
        </div></div>
      </motion.div>
    </div>
  )
}

function CommitFiles({ active, repo, status, onShowAuthor, commit, file, onFile, onClose }: {
  active: boolean
  repo: Repo
  status: RepoStatus
  onShowAuthor: (author: string) => void
  commit: Commit
  file: string
  onFile: (path: string) => void
  onClose: () => void
}) {
  const { data: files } = useFiles(repo, commit)
  const current = files?.find(f => f.path === file)
  return (
    <motion.div className="full" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0, transition: OPEN }} exit={{ opacity: 0, y: 6, transition: CLOSE }}>
    <Split path={file} side={<>
        <div className="detail-head">
          <div className="card-buttons"><CommitMenu repo={repo} commit={commit} status={status} onShowAuthor={onShowAuthor} /><button className="icon" data-tip="Back to the commits (Esc)" aria-label="Back to the commits" onClick={onClose}><Icon name="close" size={16} /></button></div>
          <CommitHeader commit={commit} />
          <pre>{commit.message.trim()}</pre>
        </div>
        {files && <FileList files={files} selected={file} onSelect={f => onFile(f.path)} arrowKeys={active} />}
      </>}>
      {current && <CommitDiff repo={repo} commit={commit.id} file={current} />}
    </Split>
    </motion.div>
  )
}
