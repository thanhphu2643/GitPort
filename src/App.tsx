import { useCallback, useRef, useState } from "react"
import { useZoom } from "./zoom"
import type { Repo } from "./api"
import { AddHostDialog, AddRepoDialog } from "./Dialogs"
import { ToastContext, useHosts, type Toast } from "./hooks"
import { Icon } from "./icons"
import { RepoView } from "./RepoView"
import { Sidebar } from "./Sidebar"

const SELECTED = "selected-repo"

function savedRepo(): Repo | null {
  try {
    return JSON.parse(localStorage.getItem(SELECTED) ?? "null") as Repo | null
  } catch {
    return null
  }
}

export function App() {
  const hosts = useHosts()
  const zoom = useZoom()
  const [selected, setSelected] = useState(savedRepo)
  const [dialog, setDialog] = useState<"host" | { repoOn: string } | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(0)

  const dismiss = useCallback((id: number) => setToasts(all => all.filter(t => t.id !== id)), [])
  const toast = useCallback((text: string, error = false) => {
    const id = nextId.current++
    setToasts(all => [...all.slice(-3), { id, text, error }])
    if (!error) setTimeout(() => dismiss(id), 5_000)
  }, [dismiss])

  const select = (repo: Repo | null) => {
    setSelected(repo)
    localStorage.setItem(SELECTED, JSON.stringify(repo))
  }

  const host = hosts.find(h => h.id === selected?.host && h.repos.includes(selected.path))
  const dialogHost = dialog && dialog !== "host" ? hosts.find(h => h.id === dialog.repoOn) : undefined

  return (
    <ToastContext.Provider value={toast}>
      <Sidebar hosts={hosts} selected={selected} onSelect={select} onAddHost={() => setDialog("host")} onAddRepo={h => setDialog({ repoOn: h.id })} />
      <main>
        {selected && host
          ? <RepoView key={`${selected.host} ${selected.path}`} repo={selected} host={host} />
          : <>
              <header className="toolbar" data-tauri-drag-region />
              <div className="empty">Choose a repo on the left, or add one with +</div>
            </>}
      </main>
      {dialog === "host" && <AddHostDialog onClose={() => setDialog(null)} onAdded={() => setDialog(null)} />}
      {dialogHost && <AddRepoDialog host={dialogHost} onClose={() => setDialog(null)} onAdded={repo => { select(repo); setDialog(null) }} />}
      {zoom && <div key={zoom} className="zoom-hud">{zoom}</div>}
      <div className="toasts" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={`toast ${t.error ? "error" : ""}`}>
            <pre>{t.text}</pre>
            <button className="icon" title="Dismiss" onClick={() => dismiss(t.id)}><Icon name="close" size={14} /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
