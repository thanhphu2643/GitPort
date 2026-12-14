import { open } from "@tauri-apps/plugin-dialog"
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { api, LOCAL, type Host, type Repo } from "./api"
import { errorText } from "./util"

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog ref={ref} onClose={onClose} onClick={e => e.target === ref.current && onClose()}>
      <div className="dialog-body"><h2>{title}</h2>{children}</div>
    </dialog>
  )
}

export function AddHostDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
  const [address, setAddress] = useState("")
  const [error, setError] = useState("")
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      onAdded(await api.addHost(address))
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <Dialog title="Add a server" onClose={onClose}>
      <form onSubmit={e => void submit(e)}>
        <input autoFocus spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="user@192.168.1.10" value={address} onChange={e => setAddress(e.target.value)} />
        <p className="hint">
          Anything that works after <code>ssh</code>, with an optional <code>:port</code>. The server needs git; GitPort
          copies a small helper to <code>~/.cache/gitport</code> there.
        </p>
        {error && <p className="error-text">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!address.trim()}>Connect</button>
        </div>
      </form>
    </Dialog>
  )
}

export function AddRepoDialog({ host, onClose, onAdded }: { host: Host; onClose: () => void; onAdded: (repo: Repo) => void }) {
  const local = host.id === LOCAL
  const [root, setRoot] = useState(local ? "" : "~")
  const [found, setFound] = useState<string[]>()
  const [filter, setFilter] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const scan = async (path: string) => {
    if (!path.trim()) return
    setBusy(true)
    setError("")
    setFound(undefined)
    try {
      setFound(await api.findRepos(host.id, path.trim()))
    } catch (e) {
      setError(errorText(e))
    }
    setBusy(false)
  }

  const browse = async () => {
    const path = await open({ directory: true, title: "Choose a repo, or a folder that contains repos" })
    if (path) {
      setRoot(path)
      await scan(path)
    }
  }

  useEffect(() => {
    if (!local) void scan("~")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const add = async (path: string) => {
    try {
      if (!host.repos.includes(path)) await api.setRepos(host.id, [...host.repos, path])
      onAdded({ host: host.id, path })
    } catch (e) {
      setError(errorText(e))
    }
  }

  const shown = found?.filter(p => p.toLowerCase().includes(filter.toLowerCase()))
  return (
    <Dialog title={`Add a repo from ${local ? "this computer" : host.address}`} onClose={onClose}>
      <form className="row" onSubmit={e => { e.preventDefault(); void scan(root) }}>
        <input spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="Folder to look in" value={root} onChange={e => setRoot(e.target.value)} />
        {local && <button type="button" onClick={() => void browse()}>Choose…</button>}
        <button className="primary" disabled={busy || !root.trim()}>{busy ? "Looking…" : "Find repos"}</button>
      </form>
      {error && <p className="error-text">{error}</p>}
      {found && found.length > 8 && <input autoFocus placeholder="Filter" value={filter} onChange={e => setFilter(e.target.value)} />}
      {shown && (
        <div className="found">
          {shown.map(p => (
            <button key={p} onClick={() => void add(p)}>
              {p.startsWith(`${host.home}/`) ? `~${p.slice(host.home.length)}` : p}
              {host.repos.includes(p) && <small> added</small>}
            </button>
          ))}
          {!shown.length && <p className="hint">No repos found. Large folders are not searched, so try a path closer to the repo.</p>}
        </div>
      )}
      <div className="buttons"><button onClick={onClose}>Close</button></div>
    </Dialog>
  )
}
