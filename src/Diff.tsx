import { useQuery } from "@tanstack/react-query"
import { useVirtualizer } from "@tanstack/react-virtual"
import { memo, useEffect, useMemo, useRef } from "react"
import { loadCommitDiff, loadWorkingDiff, type ChangedFile, type Diff, type Repo } from "./api"
import { languageOf, highlight } from "./highlight"
import { repoKey } from "./hooks"
import { DIFF_LINE, useSettings } from "./settings"
import { columns, errorText } from "./util"

type Row = { title: string } | { sign: string; text: string; oldNumber?: number; newNumber?: number }

const MAX_LINE = 2_000

function toRows(diff: Diff): Row[] {
  const rows: Row[] = []
  for (const hunk of diff.hunks) {
    rows.push({ title: hunk.title })
    let oldNumber = hunk.oldStart
    let newNumber = hunk.newStart
    for (const line of hunk.lines) {
      const sign = line[0] ?? " "
      rows.push({
        sign,
        text: line.slice(1),
        oldNumber: sign === "+" ? undefined : oldNumber++,
        newNumber: sign === "-" ? undefined : newNumber++,
      })
    }
  }
  if (diff.truncated) rows.push({ title: "The rest of this very long diff is not shown" })
  return rows
}

function HunksView({ diff, file }: { diff: Diff; file: string }) {
  const rows = useMemo(() => toRows(diff), [diff])
  const language = languageOf(file)
  const scroller = useRef<HTMLDivElement>(null)
  const line = DIFF_LINE[useSettings().diffSize]
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => line,
    overscan: 30,
  })
  // ← and → scroll long lines sideways; ↑ and ↓ already move through the files.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      const focus = document.activeElement
      if (focus instanceof HTMLTextAreaElement || (focus instanceof HTMLInputElement && focus.type !== "checkbox")) return
      if (document.querySelector("[role=dialog], [role=menu]")) return
      const el = scroller.current
      if (!el || !el.offsetParent || el.closest(".away")) return
      e.preventDefault()
      el.scrollBy({ left: (e.key === "ArrowLeft" ? -1 : 1) * el.clientWidth * 0.4, behavior: "smooth" })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  const widest = useMemo(
    () => rows.reduce((w, r) => Math.max(w, Math.min(MAX_LINE + 2, columns("title" in r ? r.title : r.text))), 0),
    [rows],
  )
  return (
    <div className="diff" ref={scroller}>
      <div style={{ height: virtual.getTotalSize(), minWidth: `calc(${widest + 2}ch + 140px)`, position: "relative" }}>
        {virtual.getVirtualItems().map(item => {
          const row = rows[item.index]
          const style = { transform: `translateY(${item.start}px)` }
          if ("title" in row) return <div key={item.key} className="diff-row diff-header" style={style}><span>{row.title}</span></div>
          const { sign, oldNumber, newNumber, text } = row
          return (
            <div key={item.key} className={`diff-row ${sign === "+" ? "added" : sign === "-" ? "removed" : ""}`} style={style}>
              <span className="line-at">
                <span className="num">{oldNumber}</span>
                <span className="num">{newNumber}</span>
                <span className="sign">{sign}</span>
              </span>
              {text.length > MAX_LINE
                ? <span className="code">{text.slice(0, MAX_LINE)} …</span>
                : <Code text={text} language={language} />}
            </div>
          )
        })}
      </div>
    </div>
  )
}

const Code = memo(function Code({ text, language }: { text: string; language?: string }) {
  // highlight.js escapes the text itself.
  return language
    ? <span className="code" dangerouslySetInnerHTML={{ __html: highlight(text, language) }} />
    : <span className="code">{text}</span>
})

function DiffState({ diff, error, file }: { diff?: Diff; error: unknown; file: string }) {
  if (error) return <div className="empty error-text">{errorText(error)}</div>
  if (!diff) return <div className="empty">Loading…</div>
  if (diff.binary) return <div className="empty">Binary file</div>
  if (!diff.hunks.length) return <div className="empty">No text changes</div>
  return <HunksView diff={diff} file={file} />
}

export function CommitDiff({ repo, commit, file }: { repo: Repo; commit: string; file: ChangedFile }) {
  const { data, error } = useQuery({
    queryKey: [...repoKey(repo), "commit-diff", commit, file.path],
    queryFn: () => loadCommitDiff(repo, commit, file),
  })
  return <DiffState key={file.path} file={file.path} diff={data} error={error} />
}

export function WorkingDiff({ repo, file }: { repo: Repo; file: ChangedFile }) {
  const { data, error } = useQuery({
    queryKey: [...repoKey(repo), "working-diff", file],
    queryFn: () => loadWorkingDiff(repo, file),
    staleTime: 0,
    // The file can change again while its status stays "modified".
    refetchInterval: 3_000,
  })
  return <DiffState key={file.path} file={file.path} diff={data} error={error} />
}
