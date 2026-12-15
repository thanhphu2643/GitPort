import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react"
import { useZoom } from "./zoom"
import { api, LOCAL, type Repo } from "./api"
import { AddHostDialog, AddRepoDialog, CloneDialog, CreateDialog, SettingsDialog } from "./Dialogs"
import { ToastContext, useHosts, type Toast } from "./hooks"
import { Icon } from "./icons"
import { RepoMenu, type MenuAction } from "./RepoMenu"
import { RepoView } from "./RepoView"
import { useSettings } from "./settings"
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
  const [dialog, setDialog] = useState<"host" | "settings" | { action: MenuAction; on: string } | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(0)

  const dismiss = useCallback((id: number) => setToasts(all => all.filter(t => t.id !== id)), [])
  const { noticeSeconds: seconds, motion, diffSize } = useSettings()
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle("no-motion", motion === "off")
    root.dataset.diff = diffSize
  }, [motion, diffSize])
  const toast = useCallback((text: string, error = false, undo?: () => void) => {
    const id = nextId.current++
    setToasts(all => [...all.slice(-3), { id, text, error, undo }])
  }, [dismiss])

  const select = (repo: Repo | null) => {
    setSelected(repo)
    localStorage.setItem(SELECTED, JSON.stringify(repo))
  }

  const host = hosts.find(h => h.id === selected?.host && h.repos.includes(selected.path))
  const repoDialog = typeof dialog === "object" ? dialog : null
  const dialogHost = repoDialog ? hosts.find(h => h.id === repoDialog.on) : undefined
  const RepoDialog = repoDialog ? { open: AddRepoDialog, clone: CloneDialog, create: CreateDialog }[repoDialog.action] : undefined

  // New repos go where the open one is.
  const target = host?.id ?? LOCAL
  const act = useCallback((action: MenuAction) => setDialog({ action, on: target }), [target])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!hasCommandKey(e) || document.querySelector("[role=dialog]")) return
      const key = e.key.toLowerCase()
      if (key === ",") {
        e.preventDefault()
        setDialog("settings")
        return
      }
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
      <Sidebar hosts={hosts} selected={selected} onSelect={select} onAddHost={() => setDialog("host")} onSettings={() => setDialog("settings")} onAddRepo={h => setDialog({ action: "open", on: h.id })} />
      <main>
        {selected && host
          ? <RepoView key={`${selected.host} ${selected.path}`} repo={selected} host={host} repoMenu={repoMenu} />
          : <>
              <header className="toolbar" data-tauri-drag-region><div className="crumbs">{repoMenu}</div></header>
              <div className="empty">Choose a repo on the left, or add one with +</div>
            </>}
      </main>
      {dialog === "host" && <AddHostDialog onClose={() => setDialog(null)} onAdded={() => setDialog(null)} />}
      {dialog === "settings" && <SettingsDialog onClose={() => setDialog(null)} />}
      {dialogHost && RepoDialog && <RepoDialog host={dialogHost} onClose={() => setDialog(null)} onAdded={repo => { select(repo); setDialog(null) }} />}
      {zoom && <div key={zoom} className="zoom-hud">{zoom}</div>}
      <div className="toasts" aria-live="polite">
        {toasts.map(t => <Notice key={t.id} toast={t} seconds={seconds} onDismiss={() => dismiss(t.id)} />)}
      </div>
      <Tips />
    </ToastContext.Provider>
  )
}

/** Closes itself when its bar has run out. Pointing at it stops the bar, to read it or press Undo. */
function Notice({ toast, seconds, onDismiss }: { toast: Toast; seconds: number; onDismiss: () => void }) {
  return (
    <div className={`toast ${toast.error ? "error" : ""}`}>
      <Icon name={toast.error ? "alert" : "done"} size={16} />
      <pre>{toast.text}</pre>
      {toast.undo && <button className="undo" onClick={() => { onDismiss(); toast.undo?.() }}>Undo</button>}
      <button className="icon" aria-label="Dismiss" onClick={onDismiss}><Icon name="close" size={14} /></button>
      {seconds > 0 && <span key={seconds} className="toast-time" style={{ "--notice": `${seconds}s` } as CSSProperties} onAnimationEnd={onDismiss} />}
    </div>
  )
}
