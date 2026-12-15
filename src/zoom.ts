import { getCurrentWebview } from "@tauri-apps/api/webview"
import { useEffect, useState, useSyncExternalStore } from "react"
import { hasCommandKey } from "./util"

const KEY = "zoom"
export const ZOOM_STEPS = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]

/** The zoom level a key press leads to: ⌘ or Ctrl with + (or =), − and 0. */
export function nextZoom(zoom: number, key: string): number | undefined {
  if (key === "+" || key === "=") return ZOOM_STEPS.find(s => s > zoom + 0.001) ?? zoom
  if (key === "-" || key === "_") return [...ZOOM_STEPS].reverse().find(s => s < zoom - 0.001) ?? zoom
  if (key === "0") return 1
}

function apply(zoom: number) {
  // The window buttons do not zoom, so the space kept for them must not either.
  document.documentElement.style.setProperty("--zoom", String(zoom))
  void getCurrentWebview().setZoom(zoom)
}

let level = 1
const listeners = new Set<() => void>()

export function setZoom(zoom: number) {
  level = zoom
  localStorage.setItem(KEY, String(zoom))
  apply(zoom)
  listeners.forEach(l => l())
}

export const useZoomLevel = () => useSyncExternalStore(listener => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}, () => level)

/** Handles the zoom keys. Returns the level as text for a moment after a change. */
export function useZoom(): string | undefined {
  const [hud, setHud] = useState<string>()

  useEffect(() => {
    level = Number(localStorage.getItem(KEY)) || 1
    let timer = 0
    if (level !== 1) apply(level)
    const onKey = (e: KeyboardEvent) => {
      const next = hasCommandKey(e) ? nextZoom(level, e.key) : undefined
      if (next === undefined) return
      e.preventDefault()
      setZoom(next)
      setHud(`${Math.round(next * 100)}%`)
      clearTimeout(timer)
      timer = window.setTimeout(() => setHud(undefined), 900)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return hud
}
