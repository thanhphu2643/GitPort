import type { ReactNode } from "react"
import type { ChangedFile } from "./api"

export function FileList({ files, selected, onSelect, before }: {
  files: ChangedFile[]
  /** The path of the selected file. */
  selected?: string
  onSelect: (file: ChangedFile) => void
  before?: (file: ChangedFile) => ReactNode
}) {
  return (
    <div className="files">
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
