import { useQuery } from "@tanstack/react-query"
import { useEffect, useMemo, useState } from "react"
import { findFiles, type Commit, type Ref, type Repo } from "./api"
import { Avatar } from "./Commits"
import { repoKey } from "./hooks"
import { useSettings } from "./settings"
import { errorText, timeText } from "./util"

const MAX_RESULTS = 200

export function Search({ initial = "", repo, commits, refs, count, onOpen }: {
  /** Text to search for at first. */
  initial?: string
  repo: Repo
  commits: Commit[]
  refs: Ref[]
  count: number
  onOpen: (id: string) => void
}) {
  const [text, setText] = useState(initial)
  const { timeStyle } = useSettings()
  const [query, setQuery] = useState(initial.trim().toLowerCase())
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim().toLowerCase()), 200)
    return () => clearTimeout(timer)
  }, [text])
  const active = query.length > 1

  // Messages, people and refs are here already; only file names have to be looked up.
  const { data: fileMatches, error, isFetching } = useQuery({
    queryKey: [...repoKey(repo), "find-files", query, count],
    queryFn: () => findFiles(repo, query, count),
    enabled: active,
  })

  const results = useMemo(() => {
    if (!active) return []
    const files = new Map(fileMatches?.map(m => [m.commit, m.files]))
    const named = new Set(refs.filter(r => r.name.toLowerCase().includes(query)).map(r => r.commit))
    return commits
      .filter(c => files.has(c.id) || named.has(c.id) || c.id.startsWith(query)
        || [c.message, c.author, c.email].some(t => t.toLowerCase().includes(query)))
      .map(commit => ({ commit, files: files.get(commit.id) ?? [] }))
  }, [active, query, commits, refs, fileMatches])

  return (
    <div className="search">
      <input autoFocus type="search" placeholder="Search messages, authors, hashes, branches and file names" value={text} onChange={e => setText(e.target.value)} />
      <p className="hint">
        {!active ? `Searches the newest ${commits.length} commits`
          : `${results.length} commits found${results.length > MAX_RESULTS ? `, showing ${MAX_RESULTS}` : ""}${isFetching ? " · searching file names…" : ""}`}
        {error && <span className="error-text"> {errorText(error)}</span>}
      </p>
      <div className="results">
        {results.slice(0, MAX_RESULTS).map(({ commit: c, files }) => (
          <button key={c.id} className="result" onClick={() => onOpen(c.id)}>
            <Avatar name={c.author} />
            <span className="message">
              {c.message.split("\n")[0]}
              {files.length > 0 && <small>{files.slice(0, 3).join("  ·  ")}{files.length > 3 && `  +${files.length - 3}`}</small>}
            </span>
            <span className="time">{timeText(c.time * 1000, timeStyle)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
