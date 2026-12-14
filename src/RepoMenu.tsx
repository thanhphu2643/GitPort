import { useState } from "react"
import { LOCAL, type Host, type Repo } from "./api"
import { Icon } from "./icons"
import { baseName, isMac, sameRepo, shortPath } from "./util"

export type MenuAction = "open" | "clone" | "create"

/** The name of the open repo; a click lists all repos and ways to get more. */
export function RepoMenu({ hosts, selected, onSelect, onClose, onAction }: {
  hosts: Host[]
  selected: Repo | null
  onSelect: (repo: Repo) => void
  onClose: (repo: Repo) => void
  onAction: (action: MenuAction) => void
}) {
  const [open, setOpen] = useState(false)
  const pick = (work: () => void) => () => { setOpen(false); work() }
  const keys = isMac ? { open: "⌘O", clone: "⌘N", create: "⇧⌘N" } : { open: "Ctrl+O", clone: "Ctrl+N", create: "Ctrl+Shift+N" }
  const withRepos = hosts.filter(h => h.repos.length)

  return (
    <div className="dropdown" onKeyDown={e => e.key === "Escape" && setOpen(false)}>
      <button className="crumb" title={selected?.path} aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{selected ? baseName(selected.path) : "Choose a repo"}</b>
        <Icon name="chevron" size={14} />
      </button>
      {open && <>
        <div className="backdrop" onClick={() => setOpen(false)} />
        <div className="menu repo-menu">
          <div className="menu-scroll">
            {withRepos.map(h => (
              <div key={h.id}>
                {(withRepos.length > 1 || h.id !== LOCAL) && <p>{h.id === LOCAL ? "This computer" : h.address}</p>}
                {h.repos.map(path => {
                  const repo = { host: h.id, path }
                  const current = sameRepo(repo, selected)
                  return (
                    <button key={path} title={path} className="checkable" onClick={pick(() => onSelect(repo))}>
                      {current && <Icon name="check" size={13} />}{shortPath(path, h.home)}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
          {withRepos.length > 0 && <hr />}
          <button className="checkable" onClick={pick(() => onAction("open"))}>Open a repo…<kbd>{keys.open}</kbd></button>
          {selected && <button className="checkable" onClick={pick(() => onClose(selected))}>Close {baseName(selected.path)}</button>}
          <hr />
          <button className="checkable" onClick={pick(() => onAction("clone"))}>Clone a repo…<kbd>{keys.clone}</kbd></button>
          <button className="checkable" onClick={pick(() => onAction("create"))}>Create a repo…<kbd>{keys.create}</kbd></button>
        </div>
      </>}
    </div>
  )
}
