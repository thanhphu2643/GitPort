import { useQuery, useQueryClient } from "@tanstack/react-query"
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
import { CLOSE, OPEN, reduceMotion } from "./motion"
import { Split } from "./Split"
import { useSettings } from "./settings"
import { colorFor, countKinds, errorText, initials, pastel, timeText } from "./util"

const ROW = 36
const CARD = 420 // the most; less when the content is short
const CARD_SPACE = 40 // around the content of a card: margins, border and padding
const LANE = 14
const MAX_LANES = 12
// Everything that moves when a commit opens or closes takes this long, on the same curve,
// so the pieces stay glued together. Also --move in style.css.
const MOVE = 300
const GAP = 8 // above and below a card
const PAD = 14 // above and below the list
// Rows beyond the window, kept so those that slide into view are already there.
const OVERSCAN = 14
const CHUNK = 6 // the window moves in steps of this many rows, not on every scroll event
const FIRST_FILES = 40 // more than a card has room for

/** Stretches something from one height to another by scaling: no layout while it moves. */
function stretch(el: Element | null, from: number, to: number, fade = false) {
  if (!el || reduceMotion()) return
  el.animate(
    [{ transform: `scaleY(${from})`, opacity: 1 }, { transform: `scaleY(${to})`, opacity: fade ? 0 : 1 }],
    { duration: MOVE, easing: "ease", fill: "forwards" },
  )
}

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

const CommitRow = memo(function CommitRow({ commit: c, graphRow, lanes, refs = NO_REFS, top, y, open, height, ready, ghost, pivot, fresh, repo, status, timeStyle, showBodies, on }: {
  commit: Commit
  graphRow: GraphRow
  lanes: number
  refs?: Ref[]
  top: boolean
  y: number
  open: boolean
  /** Of the card, while open. */
  height: number
  /** The card has said how high it is; before that nothing is animated. */
  ready: boolean
  /** The height of the card this row just closed: its background folds up, the rest is gone at once. */
  ghost?: number
  /** Rows below this one are sliding. */
  pivot: boolean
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
    <div className={`commit-row ${open ? "open" : ""} ${pivot ? "pivot" : ""} ${fresh ? "fresh" : ""}`} style={{ transform: `translateY(${y}px)`, height: open ? height : ROW }}
      onClick={e => !(e.target as Element).closest(".cell") && on.collapse()}>
      <Graph row={graphRow} lanes={lanes} tail={open ? height - ROW : 0} ready={ready} ghost={ghost ? ghost - ROW : 0} />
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
        {open && <CommitCard repo={repo} status={status} onShowAuthor={on.showAuthor} commit={c} height={height} ready={ready} onClose={() => on.toggle(c.id)} onFile={on.file} onHeight={on.height} />}
        {!open && !!ghost && <CardGhost key={ghost} height={ghost} />}
      </div>
      {/* Like the space beside the card: a click there folds the open commit. */}
      <span className="gutter" data-tip={open ? "Collapse (Esc)" : undefined}>{open && <Icon name="chevron" size={16} />}</span>
    </div>
  )
})

/** What is left of a card for the moment after it closes: its background, folding up with the rows below. */
function CardGhost({ height }: { height: number }) {
  const back = useRef<HTMLDivElement>(null)
  const size = height - GAP * 2
  useLayoutEffect(() => stretch(back.current, 1, (ROW - GAP * 2) / size, true), [size])
  return <div className="card ghost" style={{ height: size }}><div ref={back} className="card-back" /></div>
}

const laneX = (lane: number) => lane * LANE + 9

function Graph({ row, lanes, tail, ready, ghost }: { row: GraphRow; lanes: number; tail: number; ready: boolean; ghost: number }) {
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
      {(tail > 0 || ghost > 0) && <GraphTail key={tail > 0 ? "open" : "ghost"} row={row} width={width} height={tail || ghost} ready={ready || !tail} leaving={!tail} />}
    </span>
  )
}

/** Continues the lines beside an open card. It grows and shrinks by scaling, in step with the rows below. */
function GraphTail({ row, width, height, ready, leaving }: { row: GraphRow; width: number; height: number; ready: boolean; leaving: boolean }) {
  const svg = useRef<SVGSVGElement>(null)
  const shown = useRef(0)
  useLayoutEffect(() => {
    if (!ready) return
    const from = shown.current
    shown.current = leaving ? 0 : height
    if (leaving) stretch(svg.current, 1, 0)
    else if (from !== height) stretch(svg.current, from / height, 1)
  }, [height, leaving, ready])
  return (
    <svg ref={svg} className="graph-tail" width={width} height={height}>
      {row.bottom.map((l, i) => <line key={i} x1={laneX(l.to)} x2={laneX(l.to)} y1="0" y2={height} stroke={l.color} />)}
    </svg>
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
  const total = commits.length + first
  const [file, setFile] = useState<string>()
  // The height the open card asked for. Until it has, the card is laid out but nothing moves yet.
  const [card, setCard] = useState<{ id?: string; height: number }>({ height: CARD })
  const ready = !!selected && card.id === selected
  const cardHeight = ready ? card.height : CARD

  const selectedRow = selected ? commits.findIndex(c => c.id === selected) : -1
  const openIndex = selectedRow === -1 ? -1 : selectedRow + first
  const extra = openIndex === -1 ? 0 : cardHeight - ROW

  // The card that just closed leaves its background behind for one move. Known in the same render
  // as the change, so nothing blinks in between.
  const [was, setWas] = useState({ selected, cardHeight })
  const [ghost, setGhost] = useState<{ id: string; height: number }>()
  if (was.selected !== selected) {
    setWas({ selected, cardHeight })
    setGhost(was.selected && !reduceMotion() ? { id: was.selected, height: was.cardHeight } : undefined)
  } else if (was.cardHeight !== cardHeight) setWas({ selected, cardHeight })
  useEffect(() => {
    if (!ghost) return
    const timer = setTimeout(() => setGhost(undefined), MOVE + 50)
    return () => clearTimeout(timer)
  }, [ghost])
  const ghostRow = ghost ? commits.findIndex(c => c.id === ghost.id) : -1

  // Where each row is: all the same height, but for the open one.
  const yOf = (i: number) => PAD + i * ROW + (openIndex !== -1 && i > openIndex ? extra : 0)
  const rowAt = (y: number) => {
    const i = Math.floor((y - PAD) / ROW)
    return openIndex !== -1 && i > openIndex ? Math.max(openIndex, Math.floor((y - PAD - extra) / ROW)) : i
  }

  // Only the rows near the window exist. The window moves in steps, so most scrolling draws nothing again.
  const [view, setView] = useState({ top: 0, height: 900 })
  useLayoutEffect(() => {
    const list = scroller.current!
    const read = () => {
      const top = Math.floor(list.scrollTop / (CHUNK * ROW)) * CHUNK * ROW
      const height = list.clientHeight
      setView(v => (v.top === top && v.height === height ? v : { top, height }))
    }
    read()
    list.addEventListener("scroll", read, { passive: true })
    const observer = new ResizeObserver(read)
    observer.observe(list)
    return () => {
      list.removeEventListener("scroll", read)
      observer.disconnect()
    }
  }, [])
  const from = Math.max(0, rowAt(view.top) - OVERSCAN)
  const to = Math.min(total - 1, rowAt(view.top + view.height + CHUNK * ROW) + OVERSCAN)

  // Keep the open card in view when it opens or gets its real height, not when new commits move it.
  const seen = useRef<{ selected?: string; cardHeight: number }>(undefined)
  useLayoutEffect(() => {
    const before = seen.current
    const list = scroller.current
    if (openIndex !== -1 && !ready) return
    seen.current = { selected, cardHeight }
    if (!list || openIndex === -1 || (before && before.selected === selected && before.cardHeight === cardHeight)) return
    const top = yOf(openIndex)
    const room = list.clientHeight
    if (!before) list.scrollTop = top - Math.max(PAD, (room - cardHeight) / 2)
    else if (top - PAD < list.scrollTop) list.scrollTo({ top: top - PAD, behavior: reduceMotion() ? "auto" : "smooth" })
    else if (top + cardHeight + PAD > list.scrollTop + room) {
      list.scrollTo({ top: Math.min(top - PAD, top + cardHeight + PAD - room), behavior: reduceMotion() ? "auto" : "smooth" })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, cardHeight, openIndex, ready])

  // While rows slide under a still pointer, WebKit keeps the hover on the old row and moves it late,
  // so the rows that slide show no hover, and load nothing, until they have settled.
  const moving = useRef(false)
  const settled = useRef(selected)
  useLayoutEffect(() => {
    const list = scroller.current
    if (!list || settled.current === selected) return
    settled.current = selected
    moving.current = true
    list.classList.add("moving")
    clearTimeout(unprime.current)
    const timer = setTimeout(() => {
      moving.current = false
      list.classList.remove("moving", "primed")
      primed.current = 0
    }, MOVE + 40)
    return () => clearTimeout(timer)
  }, [selected])

  // A row slides on a layer of its own. Keeping one per row all the time costs a picture of every row in
  // memory, and making them in the frame the slide starts shows the graph a frame late. So they are made
  // just before: as the pointer goes down, or two frames ahead of a change that comes without a press.
  const primed = useRef(0)
  const unprime = useRef<ReturnType<typeof setTimeout>>(undefined)
  const prime = () => {
    const list = scroller.current
    if (!list || reduceMotion()) return
    if (!primed.current) primed.current = performance.now()
    list.classList.add("primed")
    clearTimeout(unprime.current)
    // A press that opened nothing.
    unprime.current = setTimeout(() => {
      if (moving.current) return
      list.classList.remove("primed")
      primed.current = 0
    }, 1500)
  }
  useEffect(() => () => clearTimeout(unprime.current), [])
  const latestSelect = useRef<(id?: string) => void>(onSelect)
  const select = (id?: string) => {
    const ready = primed.current && performance.now() - primed.current > 34
    prime()
    if (ready || reduceMotion()) onSelect(id)
    else requestAnimationFrame(() => requestAnimationFrame(() => onSelect(id)))
  }
  latestSelect.current = select
  // The first row that stays where it is; all below it slide.
  const pivot = Math.min(selectedRow === -1 ? Infinity : selectedRow, ghostRow === -1 ? Infinity : ghostRow)

  // Commits that arrive later fade in. Scrolling must not replay that, so remember all.
  const known = useRef<Set<string>>(undefined)
  const fresh = useMemo(() => {
    const before = known.current
    return new Set(before ? commits.slice(0, 50).filter(c => !before.has(c.id)).map(c => c.id) : [])
  }, [commits])
  useEffect(() => {
    known.current = new Set(commits.map(c => c.id))
  }, [commits])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active || e.key !== "Escape" || !selected || document.querySelector("[role=dialog], [role=menu]")) return
      if (file) setFile(undefined)
      else latestSelect.current(undefined)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [active, file, selected, onSelect])

  useWideWindow(active && !!file && selectedRow !== -1)

  const hasMore = commits.length >= count
  useEffect(() => {
    if (hasMore && to >= total - 50) onMore()
  }, [hasMore, to, total, onMore])

  // Load the files of a commit as the pointer reaches it, so its card opens at its full height in one move.
  const client = useQueryClient()
  const prefetch = (id: string) => {
    if (moving.current) return
    void client.prefetchQuery({ queryKey: filesKey(repo, id), queryFn: () => loadCommitFiles(repo, id), staleTime: 60_000 })
  }

  const toggle = (id: string) => {
    setFile(undefined)
    select(id === selected ? undefined : id)
  }
  const commit = commits[selectedRow]
  const collapse = () => {
    if (!selected) return
    setFile(undefined)
    select(undefined)
  }

  // Rows get the same handlers on every render, so a row draws again only when it changes.
  const latest = useRef({ toggle, collapse, prefetch, onShowAuthor, selected })
  latest.current = { toggle, collapse, prefetch, onShowAuthor, selected }
  const handlers = useMemo<RowHandlers>(() => ({
    toggle: id => latest.current.toggle(id),
    collapse: () => latest.current.collapse(),
    prefetch: id => latest.current.prefetch(id),
    showAuthor: author => latest.current.onShowAuthor(author),
    file: setFile,
    height: height => setCard(c => (c.id === latest.current.selected && c.height === height ? c : { id: latest.current.selected, height })),
  }), [])

  const rows = []
  for (let index = from; index <= to; index++) {
    const i = index - first
    if (i < 0) {
      rows.push(
        <div key="wip" className="commit-row" style={{ transform: `translateY(${yOf(index)}px)`, height: ROW }} onClick={e => (e.target as Element).closest(".cell") ? onShowChanges() : collapse()}>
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
        </div>,
      )
      continue
    }
    const c = commits[i]
    rows.push(
      <CommitRow key={c.id} commit={c} graphRow={graph.rows[i]} lanes={lanes} refs={refsOf.get(c.id)} top={i === 0}
        y={yOf(index)} open={c.id === selected} height={c.id === selected ? cardHeight : 0} ready={ready} ghost={i === ghostRow ? ghost!.height : undefined}
        pivot={i === pivot} fresh={fresh.has(c.id)}
        repo={repo} status={status} timeStyle={timeStyle} showBodies={showBodies} on={handlers} />,
    )
  }

  return (
    <div className="commits">
      <div className={`commit-list ${file && commit ? "behind" : ""}`} ref={scroller} onPointerDown={prime}>
        <div style={{ height: PAD * 2 + total * ROW + extra, position: "relative" }}>{rows}</div>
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

function CommitCard({ repo, status, onShowAuthor, commit, height, ready, onClose, onFile, onHeight }: {
  repo: Repo
  status: RepoStatus
  onShowAuthor: (author: string) => void
  commit: Commit
  /** As the list has it; the card says what it needs with onHeight. */
  height: number
  ready: boolean
  onClose: () => void
  onFile: (path: string) => void
  onHeight: (height: number) => void
}) {
  const { data: files, error } = useFiles(repo, commit)
  const head = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const measure = () => onHeight(Math.min(CARD, head.current!.offsetHeight + body.current!.offsetHeight + CARD_SPACE))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(head.current!)
    observer.observe(body.current!)
    return () => observer.disconnect()
  }, [onHeight])
  // A card shows a few files; the rest of a long list comes after it has opened, not in its first frame.
  const [allFiles, setAllFiles] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setAllFiles(true), MOVE + 100)
    return () => clearTimeout(timer)
  }, [])
  const shownFiles = files && (allFiles ? files : files.slice(0, FIRST_FILES))
  // The card has its full size at once; only its background grows, from the row it was.
  const size = height - GAP * 2
  const shown = useRef(ROW - GAP * 2)
  useLayoutEffect(() => {
    if (!ready) return
    const from = shown.current
    shown.current = size
    if (from !== size) stretch(back.current, from / size, 1)
  }, [size, ready])
  return (
    <div className="card" style={{ height: size }}>
      <div ref={back} className="card-back" />
      <div className="card-body">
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
          {shownFiles && <FileList files={shownFiles} onSelect={f => onFile(f.path)} />}
        </div></div>
      </div>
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
