import { useLayoutEffect } from "react"

let wide = 0

/** While on, the sidebar slides away and the page gets the whole window. A class on <html>, not :has(), so nothing has to be searched on each change. */
export function useWideWindow(on: boolean) {
  // Before paint, so the new width is laid out in the same frame the view changes, not in the middle of its animation.
  useLayoutEffect(() => {
    if (!on) return
    wide++
    document.documentElement.classList.add("wide")
    return () => {
      if (--wide === 0) document.documentElement.classList.remove("wide")
    }
  }, [on])
}
