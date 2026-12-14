import { useCallback, useEffect, useRef, useState } from "react"
import { useZoom } from "./zoom"
import { api, LOCAL, type Repo } from "./api"
import { AddHostDialog, AddRepoDialog, CloneDialog, CreateDialog } from "./Dialogs"
import { ToastContext, useHosts, type Toast } from "./hooks"
import { Icon } from "./icons"
import { RepoMenu, type MenuAction } from "./RepoMenu"
import { RepoView } from "./RepoView"
import { Sidebar } from "./Sidebar"
import { Tips } from "./Tips"
import { errorText, hasCommandKey } from "./util"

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
  const [dialog, setDialog] = useState<"host" | { action: MenuAction; on: string } | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(0)

  const dismiss = useCallback((id: number) => setToasts(all => all.filter(t => t.id !== id)), [])
  const toast = useCallback((text: string, error = false, undo?: () => void) => {
    const id = nextId.current++
    setToasts(all => [...all.slice(-3), { id, text, error, undo }])
    if (!error && !undo) setTimeout(() => dismiss(id), 5_000)
  }, [dismiss])

  const select = (repo: Repo | null) => {
    setSelected(repo)
    localStorage.setItem(SELECTED, JSON.stringify(repo))
  }

  const host = hosts.find(h => h.id === selected?.host && h.repos.includes(selected.path))
  const dialogHost = dialog && dialog !== "host" ? hosts.find(h => h.id === dialog.on) : undefined
  const RepoDialog = dialog && dialog !== "host" ? { open: AddRepoDialog, clone: CloneDialog, create: CreateDialog }[dialog.action] : undefined

  // New repos go where the open one is.
  const target = host?.id ?? LOCAL
  const act = useCallback((action: MenuAction) => setDialog({ action, on: target }), [target])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!hasCommandKey(e) || document.querySelector("[role=dialog]")) return
      const key = e.key.toLowerCase()
      const action = key === "o" && !e.shiftKey ? "open" : key === "n" ? (e.shiftKey ? "create" : "clone") : undefined
      if (!action) return
      e.preventDefault()
      act(action)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [act])

  const closeRepo = (repo: Repo) => {
    const repos = hosts.find(h => h.id === repo.host)?.repos ?? []
    select(null)
    api.setRepos(repo.host, repos.filter(p => p !== repo.path)).catch(e => toast(errorText(e), true))
  }
  const repoMenu = <RepoMenu hosts={hosts} selected={host ? selected : null} onSelect={select} onClose={closeRepo} onAction={act} />

  return (
    <ToastContext.Provider value={toast}>
      <Sidebar hosts={hosts} selected={selected} onSelect={select} onAddHost={() => setDialog("host")} onAddRepo={h => setDialog({ action: "open", on: h.id })} />
      <main>
        {selected && host
          ? <RepoView key={`${selected.host} ${selected.path}`} repo={selected} host={host} repoMenu={repoMenu} />
          : <>
              <header className="toolbar" data-tauri-drag-region><div className="crumbs">{repoMenu}</div></header>
              <div className="empty">Choose a repo on the left, or add one with +</div>
            </>}
      </main>
      {dialog === "host" && <AddHostDialog onClose={() => setDialog(null)} onAdded={() => setDialog(null)} />}
      {dialogHost && RepoDialog && <RepoDialog host={dialogHost} onClose={() => setDialog(null)} onAdded={repo => { select(repo); setDialog(null) }} />}
      {zoom && <div key={zoom} className="zoom-hud">{zoom}</div>}
      <div className="toasts" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={`toast ${t.error ? "error" : ""}`}>
            <Icon name={t.error ? "alert" : "done"} size={16} />
            <pre>{t.text}</pre>
            {t.undo && <button className="undo" onClick={() => { dismiss(t.id); t.undo?.() }}>Undo</button>}
            <button className="icon" aria-label="Dismiss" onClick={() => dismiss(t.id)}><Icon name="close" size={14} /></button>
          </div>
        ))}
      </div>
      <Tips />
    </ToastContext.Provider>
  )
}
