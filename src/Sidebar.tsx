import { Menu } from "@base-ui/react/menu"
import { useState, type CSSProperties } from "react"
import { api, LOCAL, type Host, type Repo } from "./api"
import { useStatus, useToast } from "./hooks"
import { Icon } from "./icons"
import { Resizer } from "./Split"
import { baseName, colorFor, errorText, isMac, sameRepo } from "./util"

const SIDEBAR = 210
const STATES = { offline: "Disconnected", connecting: "Connecting…", connected: "Connected", retrying: "Reconnecting…", failed: "Connection failed" }

export function Sidebar({ hosts, selected, onSelect, onAddRepo, onAddHost, onSettings }: {
  hosts: Host[]
  selected: Repo | null
  onSelect: (repo: Repo | null) => void
  onAddRepo: (host: Host) => void
  onAddHost: () => void
  onSettings: () => void
}) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem("sidebar-width")) || SIDEBAR)
  const resize = (to: number) => {
    const next = Math.min(380, Math.max(150, Math.round(to)))
    setWidth(next)
    localStorage.setItem("sidebar-width", String(next))
  }

  return (
    <nav className="sidebar" style={{ width, "--width": `${width}px` } as CSSProperties}>
      <div className="titlebar" data-tauri-drag-region>
        <span className="app-name">GitPort</span>
        <button className="icon" data-tip={`Settings (${isMac ? "⌘" : "Ctrl+"},)`} aria-label="Settings" onClick={onSettings}><Icon name="settings" size={16} /></button>
        <button className="icon" data-tip="Add a server" aria-label="Add a server" onClick={onAddHost}><Icon name="plus" /></button>
      </div>
      <div className="hosts">
        {hosts.map(h => <HostGroup key={h.id} host={h} selected={selected} onSelect={onSelect} onAddRepo={() => onAddRepo(h)} />)}
      </div>
      <Resizer width={width} onResize={resize} onReset={() => resize(SIDEBAR)} />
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
  const [confirming, setConfirming] = useState(false)
  const { kind } = host.status
  const message = "message" in host.status ? host.status.message : undefined
  const online = kind === "connected"
  const attempt = (work: Promise<void>) => void work.catch(e => toast(errorText(e), true))

  return (
    <section>
      <div className="host">
        <Icon name={host.id === LOCAL ? "computer" : "server"} size={15} />
        <span className="host-name" data-tip={host.id === LOCAL ? undefined : host.address}>{host.id === LOCAL ? "This computer" : host.address.replace(/^.*@/, "")}</span>
        <button className="icon" data-tip="Add a repo" aria-label="Add a repo" disabled={!online} onClick={onAddRepo}><Icon name="plus" size={14} /></button>
        <button className={`icon chevron ${open ? "" : "shut"}`} aria-label={open ? "Collapse" : "Expand"} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="chevron" size={15} />
        </button>
        {/* Last, so that the buttons that appear do not push it away from the pointer. */}
        <Menu.Root onOpenChange={() => setConfirming(false)}>
          <Menu.Trigger className="icon" data-tip={message ?? STATES[kind]} aria-label={`Connection: ${kind}`}><span className={`dot ${kind}`} /></Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="layer" align="end" sideOffset={4} collisionPadding={8}>
              <Menu.Popup className="menu host-menu">
                <p className="menu-label">{message ?? STATES[kind]}</p>
                {!online && kind !== "connecting" && <Menu.Item className="menu-item" onClick={() => attempt(api.connect(host.id))}>Connect</Menu.Item>}
                {kind !== "offline" && kind !== "failed" && <Menu.Item className="menu-item" onClick={() => attempt(api.disconnect(host.id))}>Disconnect</Menu.Item>}
                {host.id !== LOCAL && <>
                  <Menu.Separator className="menu-line" />
                  <Menu.Item className="menu-item danger" closeOnClick={confirming} onClick={() => {
                    if (!confirming) return setConfirming(true)
                    if (selected?.host === host.id) onSelect(null)
                    attempt(api.removeHost(host.id))
                  }}>{confirming ? "Remove from this list?" : "Remove server"}</Menu.Item>
                </>}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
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
    <div className={`repo ${selected ? "selected" : ""} ${online ? "" : "faded"}`} data-tip={error ? errorText(error) : repo.path}>
      <button className="repo-button" onClick={onSelect}>
        <span className="square" style={{ background: colorFor(repo.path) }} />
        <span className="repo-name">{baseName(repo.path)}</span>
        <span className="badges">
          {error && <span className="error-text">!</span>}
          {changes > 0 && <span key={changes} className="changed pop">{changes}</span>}
          {!!data?.ahead && <span key={`u${data.ahead}`} className="pop" data-tip="Commits to push">↑{data.ahead}</span>}
          {!!data?.behind && <span key={`d${data.behind}`} className="pop" data-tip="Commits to pull">↓{data.behind}</span>}
        </span>
      </button>
      <button className="icon remove" data-tip="Remove from this list (the files stay)" aria-label="Remove from this list" onClick={onRemove}><Icon name="close" size={13} /></button>
    </div>
  )
}
