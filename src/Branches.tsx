import { useQuery } from "@tanstack/react-query"
import { useState, type CSSProperties } from "react"
import { git, loadBranches, type Branch, type Repo, type RepoStatus } from "./api"
import { repoKey, useAction } from "./hooks"
import { Icon } from "./icons"
import { useSettings } from "./settings"
import { colorFor, errorText, timeText } from "./util"

export function Branches({ repo, status, blocked }: { repo: Repo; status: RepoStatus; blocked: boolean }) {
  const [text, setText] = useState("")
  const { timeStyle } = useSettings()
  const [showGone, setShowGone] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const action = useAction(repo)
  const { data, error } = useQuery({
    queryKey: [...repoKey(repo), "branches", status.head, status.branch, status.refsKey],
    queryFn: () => loadBranches(repo),
    placeholderData: previous => previous,
  })

  const name = text.trim()
  const matching = data?.filter(b => `${b.local?.name ?? ""} ${b.remote?.name ?? ""}`.toLowerCase().includes(name.toLowerCase()))
  // Usually finished work that only this computer still has. A search finds it all the same.
  const isOld = (b: Branch) => b.gone && !b.current && !b.main
  const old = matching?.filter(isOld) ?? []
  const shown = matching && [...matching.filter(b => !isOld(b)), ...(showGone || name ? old : [])]
  const canCreate = !!name && !!data && !data.some(b => b.name === name)
  const create = () => {
    if (!canCreate || blocked) return
    action.run({ name: `Create ${name}`, run: () => git.switch(repo, name, true) })
    setText("")
  }
  const remove = (branches: Branch[]) => {
    const tips = branches.flatMap(b => b.local ?? [])
    action.run({
      name: tips.length === 1 ? `Delete ${tips[0].name}` : `Delete ${tips.length} local branches`,
      run: () => git.deleteBranches(repo, tips),
      undo: () => git.restoreBranches(repo, tips),
    })
    setConfirming(false)
  }
  const open = (b: Branch) => {
    // git switch makes a local branch from a remote one when given the name without the remote.
    if (!b.current && !blocked) action.run({ name: `Switch to ${b.name}`, run: () => git.switch(repo, b.name) })
  }

  return (
    <div className="branches">
      <form className="branch-find" onSubmit={e => { e.preventDefault(); create() }}>
        <input autoFocus spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="Find or create a branch" value={text} onChange={e => setText(e.target.value)} />
        {canCreate && <button className="primary" disabled={blocked}>Create from {status.branch ?? "here"}</button>}
      </form>
      <div className="branch-row head"><span /><span className="track"><span>Local</span><span>Remote</span></span><span /><span /></div>
      {error && <p className="error-text">{errorText(error)}</p>}
      <div className="branch-rows">
        {shown?.map(b => (
          <div key={b.local ? `local ${b.name}` : b.remote!.name} className={`branch-row ${isOld(b) ? "gone" : ""}`}
            style={{ "--color": colorFor(b.name) } as CSSProperties} onDoubleClick={() => open(b)}>
            <span className="distance">
              {b.current ? <b>Current branch</b>
                : b.ahead === null ? "" : !b.ahead && !b.behind ? "Same as current"
                : <><b>{b.ahead}</b> ahead, <b>{b.behind}</b> behind</>}
            </span>
            <span className="track">
              {b.local && <span className="label" data-tip={b.local.name}>{b.current && <Icon name="check" size={12} />}<span className="label-name">{b.local.name}</span></span>}
              <span className={`link ${b.local && b.remote ? "" : "loose"}`} data-tip={b.push || b.pull ? `${b.push} to push, ${b.pull} to pull` : undefined}>
                {(b.push > 0 || b.pull > 0) && <em>{b.push > 0 && `↑${b.push}`} {b.pull > 0 && `↓${b.pull}`}</em>}
              </span>
              {b.gone && <span className="gone-note">deleted on the remote</span>}
              {b.remote && <span className="label remote" data-tip={b.remote.name}><span className="label-name">{b.remote.name}</span></span>}
            </span>
            <span className="time" data-tip={new Date(b.time * 1000).toLocaleString()}>{timeText(b.time * 1000, timeStyle)}</span>
            {b.current ? <span /> : (
              <span className="branch-actions">
                <button className="switch" disabled={blocked} onClick={() => open(b)}>Switch</button>
                {b.local && !b.main && (
                  <button className="icon danger" aria-label={`Delete ${b.name}`} data-tip={b.remote ? "Delete the local branch; the one on the remote stays" : "Delete this local branch"}
                    disabled={blocked} onClick={() => remove([b])}><Icon name="trash" size={15} /></button>
                )}
              </span>
            )}
          </div>
        ))}
        {old.length > 0 && !name && (
          <div className="gone-bar" onMouseLeave={() => setConfirming(false)}>
            <button onClick={() => setShowGone(!showGone)}>
              {showGone ? "Hide" : "Show"} {old.length} local {old.length === 1 ? "branch" : "branches"} deleted on the remote
            </button>
            <button className="danger" disabled={blocked} onClick={() => (confirming ? remove(old) : setConfirming(true))}>
              <Icon name="trash" size={14} />{confirming ? `Really delete all ${old.length}?` : "Delete all"}
            </button>
          </div>
        )}
        {shown?.length === 0 && !old.length && <p className="hint">{data?.length ? "No branch with this name. Press Enter to create it." : "No branches yet. Make the first commit."}</p>}
      </div>
    </div>
  )
}
