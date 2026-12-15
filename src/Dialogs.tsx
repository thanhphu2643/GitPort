import { Dialog as Base } from "@base-ui/react/dialog"
import { open } from "@tauri-apps/plugin-dialog"
import { useEffect, useState, type FormEvent, type ReactNode } from "react"
import { api, LOCAL, type Diverged, type Host, type Repo } from "./api"
import { errorText, shortPath } from "./util"

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Base.Root open onOpenChange={open => !open && onClose()}>
      <Base.Portal>
        <Base.Backdrop className="dialog-backdrop" />
        <Base.Popup className="dialog"><Base.Title>{title}</Base.Title>{children}</Base.Popup>
      </Base.Portal>
    </Base.Root>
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

/** Asks how to go on after a pull that found commits on both sides. */
export function DivergedDialog({ info, onClose, onChoose }: { info: Diverged; onClose: () => void; onChoose: (how: "merge" | "rebase" | "take") => void }) {
  const { branch, upstream, ahead, behind, copies, backup } = info
  const count = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`
  const rewritten = copies * 2 > ahead
  const take = { how: "take", title: `Use ${upstream}`, text: `Your version stays in a new branch, ${backup}.` } as const
  const join = [
    { how: "merge", title: "Merge", text: "Keep both sides as they are and join them with a merge commit." },
    { how: "rebase", title: "Rebase", text: `Put your ${count(ahead)} on top of ${upstream}, with new ids.` },
  ] as const
  return (
    <Dialog title={`${branch} and ${upstream} have diverged`} onClose={onClose}>
      <p className="hint">{count(ahead)} {ahead === 1 ? "is" : "are"} only here, and {count(behind)} {behind === 1 ? "is" : "are"} only on {upstream}. Nothing has been pulled yet.</p>
      {rewritten && <p className="warning">
        {ahead === 1 ? "Your commit is" : `${copies === ahead ? "All" : copies} of your ${count(ahead)} are`} also on {upstream} with other ids, so its
        history was probably rewritten. Merging and then pushing would bring the old history back.
      </p>}
      <div className="choices">
        {(rewritten ? [take, ...join] : [...join, take]).map(({ how, title, text }, i) => (
          <button key={how} autoFocus={!i} onClick={() => onChoose(how)}><b>{title}{!i && rewritten && <em>Recommended</em>}</b>{text}</button>
        ))}
      </div>
      <div className="buttons"><button onClick={onClose}>Cancel</button></div>
    </Dialog>
  )
}

interface RepoDialogProps {
  host: Host
  onClose: () => void
  onAdded: (repo: Repo) => void
}

const placeOf = (host: Host) => (host.id === LOCAL ? "this computer" : host.address)

/** The folder that holds the newest repo in the list, as a first guess for another one. */
function usualFolder(host: Host): string {
  const last = host.repos[host.repos.length - 1]
  return last ? shortPath(last.replace(/[\\/][^\\/]+$/, ""), host.home) : "~"
}

function FolderInput({ host, value, onChange }: { host: Host; value: string; onChange: (folder: string) => void }) {
  const browse = async () => {
    const path = await open({ directory: true, title: "Choose the folder to put the repo in" })
    if (path) onChange(path)
  }
  return (
    <div className="row">
      <input spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label="Folder" value={value} onChange={e => onChange(e.target.value)} />
      {host.id === LOCAL && <button type="button" onClick={() => void browse()}>Choose…</button>}
    </div>
  )
}

/** Makes a repo, adds it to the list and opens it. */
function NewRepoForm({ host, title, button, busyText, ready, make, onClose, onAdded, children }: RepoDialogProps & {
  title: string
  button: string
  busyText: string
  ready: boolean
  make: () => Promise<string>
  children: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError("")
    try {
      const path = await make()
      await api.setRepos(host.id, [...host.repos.filter(p => p !== path), path])
      onAdded({ host: host.id, path })
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={e => void submit(e)}>
        {children}
        {error && <p className="error-text">{error}</p>}
        <div className="buttons">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !ready}>{busy ? busyText : button}</button>
        </div>
      </form>
    </Dialog>
  )
}

export function CloneDialog(props: RepoDialogProps) {
  const { host } = props
  const [url, setUrl] = useState("")
  const [folder, setFolder] = useState(() => usualFolder(host))
  return (
    <NewRepoForm {...props} title={`Clone a repo to ${placeOf(host)}`} button="Clone" busyText="Cloning…"
      ready={!!url.trim() && !!folder.trim()} make={() => api.cloneRepo(host.id, url, folder)}>
      <label>Address<input autoFocus spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="https://github.com/owner/repo.git" value={url} onChange={e => setUrl(e.target.value)} /></label>
      <label>Put it in<FolderInput host={host} value={folder} onChange={setFolder} /></label>
    </NewRepoForm>
  )
}

export function CreateDialog(props: RepoDialogProps) {
  const { host } = props
  const [name, setName] = useState("")
  const [folder, setFolder] = useState(() => usualFolder(host))
  return (
    <NewRepoForm {...props} title={`Create a repo on ${placeOf(host)}`} button="Create" busyText="Creating…"
      ready={!!name.trim() && !!folder.trim()} make={() => api.createRepo(host.id, `${folder.trim().replace(/[\\/]+$/, "")}/${name.trim()}`)}>
      <label>Name<input autoFocus spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="my-project" value={name} onChange={e => setName(e.target.value)} /></label>
      <label>Put it in<FolderInput host={host} value={folder} onChange={setFolder} /></label>
    </NewRepoForm>
  )
}

export function AddRepoDialog({ host, onClose, onAdded }: RepoDialogProps) {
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
              {shortPath(p, host.home)}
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

/** Names a new branch or tag at a commit. */
export function NewRefDialog({ kind, at, onClose, onCreate }: {
  kind: "branch" | "tag"
  /** The short hash of the commit. */
  at: string
  onClose: () => void
  onCreate: (name: string, extra: { switchTo: boolean; message: string }) => void
}) {
  const [name, setName] = useState("")
  const [switchTo, setSwitchTo] = useState(true)
  const [message, setMessage] = useState("")
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) onCreate(name.trim(), { switchTo, message })
  }
  return (
    <Dialog title={`Create a ${kind} at ${at}`} onClose={onClose}>
      <form onSubmit={submit}>
        <label>Name<input autoFocus spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder={kind === "branch" ? "feature/my-change" : "v1.0.0"} value={name} onChange={e => setName(e.target.value.replace(/\s/g, "-"))} /></label>
        {kind === "branch"
          ? <label className="check"><input type="checkbox" checked={switchTo} onChange={e => setSwitchTo(e.target.checked)} />Switch to it</label>
          : <label>Message<input placeholder="Optional; makes an annotated tag" value={message} onChange={e => setMessage(e.target.value)} /></label>}
        <div className="buttons">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!name.trim()}>Create {kind}</button>
        </div>
      </form>
    </Dialog>
  )
}

/** Asks before something that cannot be undone. */
export function ConfirmDialog({ title, text, button, onClose, onConfirm }: {
  title: string
  text: ReactNode
  button: string
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p className="hint">{text}</p>
      <div className="buttons">
        <button autoFocus onClick={onClose}>Cancel</button>
        <button className="primary danger" onClick={onConfirm}>{button}</button>
      </div>
    </Dialog>
  )
}
