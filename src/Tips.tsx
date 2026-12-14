import { Tooltip } from "@base-ui/react/tooltip"
import { useEffect, useState } from "react"

const DELAY = 500

/** Shows the data-tip of whatever the pointer or the keyboard focus rests on. One for the whole app. */
export function Tips() {
  const [tip, setTip] = useState<{ anchor: Element; text: string }>()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let timer = 0
    let anchor: Element | null = null
    const hide = () => {
      clearTimeout(timer)
      anchor = null
      setOpen(false)
    }
    const show = (target: EventTarget | null) => {
      const next = target instanceof Element ? target.closest("[data-tip]") : null
      if (next === anchor) return
      hide()
      anchor = next
      if (!next) return
      timer = window.setTimeout(() => {
        const text = next.getAttribute("data-tip")
        if (!text || !next.isConnected) return
        setTip({ anchor: next, text })
        setOpen(true)
      }, DELAY)
    }
    const onOver = (e: PointerEvent) => show(e.target)
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.matches(":focus-visible")) show(e.target)
    }
    document.addEventListener("pointerover", onOver)
    document.documentElement.addEventListener("pointerleave", hide)
    document.addEventListener("focusin", onFocus)
    document.addEventListener("focusout", hide)
    document.addEventListener("pointerdown", hide, true)
    document.addEventListener("keydown", hide, true)
    document.addEventListener("scroll", hide, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("pointerover", onOver)
      document.documentElement.removeEventListener("pointerleave", hide)
      document.removeEventListener("focusin", onFocus)
      document.removeEventListener("focusout", hide)
      document.removeEventListener("pointerdown", hide, true)
      document.removeEventListener("keydown", hide, true)
      document.removeEventListener("scroll", hide, true)
    }
  }, [])

  return (
    <Tooltip.Root open={open} disableHoverablePopup>
      <Tooltip.Portal>
        <Tooltip.Positioner className="tip-layer" anchor={tip?.anchor} sideOffset={6} collisionPadding={8}>
          <Tooltip.Popup className="tip">{tip?.text}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
