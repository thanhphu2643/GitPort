import { useState, type PointerEvent } from "react"
import { api, LOCAL, type Host, type Repo } from "./api"
import { useStatus, useToast } from "./hooks"
import { Icon } from "./icons"
import { baseName, colorFor, errorText, sameRepo } from "./util"

const SIDEBAR = 200

export function Sidebar({ hosts, selected, onSelect, onAddRepo, onAddHost }: {
  hosts: Host[]
  selected: Repo | null
  onSelect: (repo: Repo | null) => void
  onAddRepo: (host: Host) => void
  onAddHost: () => void
}) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem("sidebar-width")) || SIDEBAR)
  const resize = (to: number) => {
    const next = Math.min(380, Math.max(150, Math.round(to)))
    setWidth(next)
    localStorage.setItem("sidebar-width", String(next))
  }
  const startResize = (e: PointerEvent<HTMLElement>) => {
    const from = e.clientX - width
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    handle.onpointermove = move => resize(move.clientX - from)
    handle.onlostpointercapture = () => { handle.onpointermove = null }
  }

  return (
    <nav className="sidebar" style={{ width }}>
      <div className="titlebar" data-tauri-drag-region>
        <span className="app-name">GitPort</span>
        <button className="icon" title="Add a server" onClick={onAddHost}><Icon name="plus" /></button>
      </div>
      <div className="hosts">
        {hosts.map(h => <HostGroup key={h.id} host={h} selected={selected} onSelect={onSelect} onAddRepo={() => onAddRepo(h)} />)}
      </div>
      <div className="resizer" title="Drag to resize, double-click to reset" onPointerDown={startResize} onDoubleClick={() => resize(SIDEBAR)} />
    </nav>
  )
}

function HostGroup({ host, selected, onSelect, onAddRepo }: {
  host: Host
  selected: Repo | null
  onSelect: (repo: Repo | null) => void
  onAddRepo: () => void
}) {
  const toast = useToast()
  const [open, setOpen] = useState(true)
  const [menu, setMenu] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const { kind } = host.status
  const message = "message" in host.status ? host.status.message : undefined
  const online = kind === "connected"
  const attempt = (work: Promise<void>) => void work.catch(e => toast(errorText(e), true))
  const closeMenu = () => { setMenu(false); setConfirming(false) }

  return (
    <section>
      <div className="host">
        <Icon name={host.id === LOCAL ? "computer" : "server"} size={15} />
        <span className="host-name" title={host.address}>{host.id === LOCAL ? "This computer" : host.address.replace(/^.*@/, "")}</span>
        <button className="icon" title="Add a repo" disabled={!online} onClick={onAddRepo}><Icon name="plus" size={14} /></button>
        <button className="icon" title={message ?? kind} aria-label={`Connection: ${kind}`} onClick={() => setMenu(true)}>
          <span className={`dot ${kind}`} />
        </button>
        <button className={`icon chevron ${open ? "" : "shut"}`} title={open ? "Collapse" : "Expand"} onClick={() => setOpen(!open)}>
          <Icon name="chevron" size={15} />
        </button>
        {menu && <>
          <div className="backdrop" onClick={closeMenu} />
          <div className="menu host-menu">
            <p>{message ?? { offline: "Disconnected", connecting: "Connecting…", connected: "Connected", retrying: "", failed: "" }[kind]}</p>
            {!online && kind !== "connecting" && <button onClick={() => { closeMenu(); attempt(api.connect(host.id)) }}>Connect</button>}
            {kind !== "offline" && kind !== "failed" && <button onClick={() => { closeMenu(); attempt(api.disconnect(host.id)) }}>Disconnect</button>}
            {host.id !== LOCAL && (confirming
              ? <button className="danger" onClick={() => {
                  closeMenu()
                  if (selected?.host === host.id) onSelect(null)
                  attempt(api.removeHost(host.id))
                }}>Remove from this list?</button>
              : <button className="danger" onClick={() => setConfirming(true)}>Remove server</button>)}
          </div>
        </>}
      </div>
      <div className={`fold ${open ? "" : "folded"}`} inert={!open}><div>
        {(kind === "failed" || kind === "retrying") && (
          <div className="host-error">
            {message}{" "}
            {kind === "failed" ? <button onClick={() => attempt(api.connect(host.id))}>Connect</button> : "· reconnecting…"}
          </div>
        )}
        {host.repos.map(path => {
          const repo = { host: host.id, path }
          return (
            <RepoItem key={path} repo={repo} online={online} selected={sameRepo(repo, selected)} onSelect={() => onSelect(repo)}
              onRemove={() => {
                if (sameRepo(repo, selected)) onSelect(null)
                attempt(api.setRepos(host.id, host.repos.filter(p => p !== path)))
              }} />
          )
        })}
        {online && !host.repos.length && <button className="add-first" onClick={onAddRepo}>Add a repo…</button>}
      </div></div>
    </section>
  )
}

function RepoItem({ repo, online, selected, onSelect, onRemove }: {
  repo: Repo
  online: boolean
  selected: boolean
  onSelect: () => void
  onRemove: () => void
}) {
  const { data, error } = useStatus(repo, online, selected)
  const changes = data?.files.length ?? 0
  return (
    <div className={`repo ${selected ? "selected" : ""} ${online ? "" : "faded"}`} title={error ? errorText(error) : repo.path}>
      <button className="repo-button" onClick={onSelect}>
        <span className="square" style={{ background: colorFor(repo.path) }} />
        <span className="repo-name">{baseName(repo.path)}</span>
        <span className="badges">
          {error && <span className="error-text">!</span>}
          {changes > 0 && <span key={changes} className="changed pop">{changes}</span>}
          {!!data?.ahead && <span key={`u${data.ahead}`} className="pop" title="Commits to push">↑{data.ahead}</span>}
          {!!data?.behind && <span key={`d${data.behind}`} className="pop" title="Commits to pull">↓{data.behind}</span>}
        </span>
      </button>
      <button className="icon remove" title="Remove from this list (the files stay)" onClick={onRemove}><Icon name="close" size={13} /></button>
    </div>
  )
}
