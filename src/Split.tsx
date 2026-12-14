import { useRef, useState, type PointerEvent, type ReactNode } from "react"
import { Icon } from "./icons"

/** A border that can be dragged. Reports the width the thing to its left should get. */
export function Resizer({ width, onResize, onReset }: { width: number; onResize: (to: number) => void; onReset: () => void }) {
  const start = (e: PointerEvent<HTMLElement>) => {
    const from = e.clientX - width
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    handle.onpointermove = move => onResize(move.clientX - from)
    handle.onlostpointercapture = () => { handle.onpointermove = null }
  }
  return <div className="resizer" onPointerDown={start} onDoubleClick={onReset} />
}

const WIDTH = 340
const MIN = 200
const DIFF_MIN = 260 // also in style.css

/** Files on the left and a diff on the right. The left side can be resized and hidden. */
export function Split({ side, path, children, className = "" }: { side: ReactNode; path?: string; children: ReactNode; className?: string }) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem("files-width")) || WIDTH)
  const [hidden, setHidden] = useState(() => localStorage.getItem("files-hidden") === "true")
  const box = useRef<HTMLDivElement>(null)
  const hide = (value: boolean) => {
    setHidden(value)
    localStorage.setItem("files-hidden", String(value))
  }
  const resize = (to: number) => {
    // Dragging far beyond the smallest width hides the side.
    hide(to < MIN / 2)
    const most = box.current!.clientWidth - DIFF_MIN
    const next = to < MIN / 2 ? WIDTH : Math.max(MIN, Math.min(most, Math.round(to)))
    setWidth(next)
    localStorage.setItem("files-width", String(next))
  }
  const label = hidden ? "Show the files" : "Hide the files"

  return (
    <div ref={box} className={`split ${hidden ? "side-hidden" : ""} ${className}`}>
      <div className="side" style={{ width: hidden ? 0 : width }} inert={hidden}>{side}</div>
      <div className="split-border"><Resizer width={width} onResize={resize} onReset={() => resize(WIDTH)} /></div>
      <div className="main">
        <div className="path">
          <button className="icon" data-tip={label} aria-label={label} onClick={() => hide(!hidden)}><Icon name={hidden ? "show" : "hide"} size={16} /></button>
          <span>{path}</span>
        </div>
        {children}
      </div>
    </div>
  )
}
