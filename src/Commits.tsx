import { useQuery } from "@tanstack/react-query"
import { useVirtualizer } from "@tanstack/react-virtual"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { loadCommitFiles, type Commit, type Ref, type Repo, type RepoStatus } from "./api"
import { CommitDiff } from "./Diff"
import { FileList } from "./FileList"
import { layoutGraph, type GraphRow } from "./graph"
import { repoKey, useToast } from "./hooks"
import { Icon } from "./icons"
import { colorFor, countKinds, errorText, initials, pastel, timeAgo } from "./util"

const ROW = 40
const CARD = 420
const LANE = 14
const MAX_LANES = 12
const ANIMATION = 300 // --slow in style.css

export function Avatar({ name }: { name: string }) {
  return <span className="avatar" style={{ background: pastel(colorFor(name)) }} title={name}>{initials(name)}</span>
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
    .map(r => ({ name: r.name, color: pastel(colorFor(shortName(r))), head: r.kind === "branch" && r.name === head }))
    .sort((a, b) => Number(b.head) - Number(a.head))
}

function Labels({ labels }: { labels: Label[] }) {
  if (!labels.length) return null
  return (
    <span className="labels" title={labels.map(l => l.name).join("\n")}>
      <span className="label" style={{ background: labels[0].color }}>
        {labels[0].head && <Icon name="check" size={13} />}
        <span className="label-name">{labels[0].name}</span>
      </span>
      {labels.length > 1 && <span className="label" style={{ background: labels[0].color }}>+{labels.length - 1}</span>}
    </span>
  )
}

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

export function Commits({ repo, status, commits, refs, count, onMore, selected, onSelect, onShowChanges }: {
  repo: Repo
  status: RepoStatus
  commits: Commit[]
  refs: Ref[]
  count: number
  onMore: () => void
  selected?: string
  onSelect: (id?: string) => void
  onShowChanges: () => void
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
  const first = files.length ? 1 : 0
  const [file, setFile] = useState<string>()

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
    estimateSize: i => (i === openIndex ? CARD : ROW),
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
  useLayoutEffect(() => virtual.measure(), [virtual, openIndex])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !selected || document.querySelector("dialog, .menu")) return
      if (file) setFile(undefined)
      else onSelect(undefined)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [file, selected, onSelect])

  const items = virtual.getVirtualItems()
  const last = items[items.length - 1]?.index ?? 0
  const hasMore = commits.length >= count

  useEffect(() => {
    if (hasMore && last >= commits.length - 50) onMore()
  }, [hasMore, last, commits.length, onMore])

  const toggle = (id: string) => {
    setFile(undefined)
    onSelect(id === selected ? undefined : id)
  }
  const commit = commits[selectedRow]

  return (
    <div className="commits">
      <div className={`commit-list ${file && commit ? "behind" : ""}`} ref={scroller}>
        <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
          {items.map(item => {
            const style = { transform: `translateY(${item.start}px)`, height: item.size }
            const i = item.index - first
            if (i < 0) {
              return (
                <div key="wip" className="commit-row" style={style} onClick={onShowChanges}>
                  <span className="refs" />
                  <div className="cell">
                    <div className="summary">
                      <span className="avatar wip" />
                      <span className="message">{files.length} changed {files.length === 1 ? "file" : "files"}</span>
                      <span className="counts">
                        {countKinds(files).map(([kind, n]) => <span key={kind}>{n}<b className={`type-${kind}`}>{kind}</b></span>)}
                      </span>
                    </div>
                  </div>
                  <span style={{ width: lanes * LANE + 6, flex: "none" }} />
                  <span className="time" />
                </div>
              )
            }
            const c = commits[i]
            const time = timeAgo(c.time * 1000)
            const sameTime = i > 0 && timeAgo(commits[i - 1].time * 1000) === time
            const open = c.id === selected
            return (
              <div key={c.id} className={`commit-row ${open ? "open" : ""} ${fresh.has(c.id) ? "fresh" : ""}`} style={style}>
                <span className="refs"><Labels labels={labelsFor(refsOf.get(c.id) ?? [], status.branch)} /></span>
                <div className="cell">
                  <div className="summary" onClick={() => toggle(c.id)}>
                    <Avatar name={c.author} />
                    <span className="message">{c.stash && <i>stash </i>}{c.message.replace(/\s+/g, " ")}</span>
                  </div>
                  {(open || c.id === closing) && (
                    <CommitCard repo={repo} commit={c} leaving={!open} onClose={() => toggle(c.id)} onFile={setFile} />
                  )}
                </div>
                <Graph row={graph.rows[i]} lanes={lanes} />
                <span className="time" title={new Date(c.time * 1000).toLocaleString()}>{sameTime && !open ? "" : time}</span>
              </div>
            )
          })}
        </div>
      </div>
      {file && commit && (
        <CommitFiles repo={repo} commit={commit} file={file} onFile={setFile} onClose={() => setFile(undefined)} />
      )}
    </div>
  )
}

function useFiles(repo: Repo, commit: Commit) {
  return useQuery({
    queryKey: [...repoKey(repo), "commit-files", commit.id],
    queryFn: () => loadCommitFiles(repo, commit.id),
  })
}

function CommitHeader({ commit }: { commit: Commit }) {
  const toast = useToast()
  return (
    <p className="meta">
      <Avatar name={commit.author} />
      <span>
        {new Date(commit.time * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} by <b title={commit.email}>{commit.author}</b>
      </span>
      <button className="sha" title="Copy the full hash" onClick={() => {
        void navigator.clipboard.writeText(commit.id).then(() => toast("Hash copied"))
      }}>{commit.id.slice(0, 7)}</button>
    </p>
  )
}

function CommitCard({ repo, commit, leaving, onClose, onFile }: {
  repo: Repo
  commit: Commit
  leaving: boolean
  onClose: () => void
  onFile: (path: string) => void
}) {
  const { data: files, error } = useFiles(repo, commit)
  return (
    <div className={`card ${leaving ? "leaving" : ""}`} inert={leaving}>
      <div className="card-buttons">
        {!!files?.length && <button className="icon" title="Show the changes" onClick={() => onFile(files[0].path)}><Icon name="expand" size={16} /></button>}
        <button className="icon" title="Close (Esc)" onClick={onClose}><Icon name="close" size={16} /></button>
      </div>
      <CommitHeader commit={commit} />
      <div className="card-scroll">
        <pre>{commit.message.trim()}</pre>
        {error && <p className="error-text">{errorText(error)}</p>}
        {!files && !error && <p className="hint">Loading files…</p>}
        {files?.length === 0 && <p className="hint">This commit changes no files</p>}
        {files && <FileList files={files} onSelect={f => onFile(f.path)} />}
      </div>
    </div>
  )
}

function CommitFiles({ repo, commit, file, onFile, onClose }: {
  repo: Repo
  commit: Commit
  file: string
  onFile: (path: string) => void
  onClose: () => void
}) {
  const { data: files } = useFiles(repo, commit)
  const current = files?.find(f => f.path === file)
  return (
    <div className="split full">
      <div className="side">
        <div className="detail-head">
          <div className="card-buttons"><button className="icon" title="Back to the commits (Esc)" onClick={onClose}><Icon name="close" size={16} /></button></div>
          <CommitHeader commit={commit} />
          <pre>{commit.message.trim()}</pre>
        </div>
        {files && <FileList files={files} selected={file} onSelect={f => onFile(f.path)} />}
      </div>
      <div className="main">
        {current && <><div className="path">{current.path}</div><CommitDiff repo={repo} commit={commit.id} file={current} /></>}
      </div>
    </div>
  )
}
