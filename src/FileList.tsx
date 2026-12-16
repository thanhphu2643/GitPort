import { useEffect, useRef, type ReactNode } from "react"
import type { ChangedFile } from "./api"

/** True while typing, or while a dialog or menu has the keys. */
function keysTaken() {
  const field = document.activeElement
  return field instanceof HTMLInputElement && field.type !== "checkbox"
    || field instanceof HTMLTextAreaElement
    || !!document.querySelector("[role=dialog], [role=menu]")
}

export function FileList({ files, selected, onSelect, before, arrowKeys }: {
  files: ChangedFile[]
  /** The path of the selected file. */
  selected?: string
  onSelect: (file: ChangedFile) => void
  before?: (file: ChangedFile) => ReactNode
  /** ↑ and ↓ move the selection. Only for the one list on screen that shows a diff. */
  arrowKeys?: boolean
}) {
  const list = useRef<HTMLDivElement>(null)
  const latest = useRef({ files, selected, onSelect })
  latest.current = { files, selected, onSelect }

  useEffect(() => {
    if (!arrowKeys) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.metaKey || e.ctrlKey || e.altKey || keysTaken()) return
      const { files, selected, onSelect } = latest.current
      if (!files.length) return
      e.preventDefault()
      const at = files.findIndex(f => f.path === selected)
      const next = at === -1 ? 0 : Math.max(0, Math.min(files.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))
      if (next !== at) onSelect(files[next])
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [arrowKeys])

  // Keep the selected file in view as the keys move it.
  useEffect(() => {
    list.current?.querySelector(".file.selected")?.scrollIntoView({ block: "nearest" })
  }, [selected])

  return (
    <div className="files" ref={list}>
      {files.map(f => {
        const cut = f.path.lastIndexOf("/") + 1
        return (
          <div key={f.path} className={`file ${f.path === selected ? "selected" : ""}`} data-tip={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
            {before?.(f)}
            <button className="file-button" onClick={() => onSelect(f)}>
              <span className={`type type-${f.kind}`}>{f.kind}</span>
              <span className="file-name">{f.path.slice(cut)}</span>
              <span className="file-dir">{f.path.slice(0, cut)}</span>
            </button>
          </div>
        )
      })}
    </div>
  )
}
