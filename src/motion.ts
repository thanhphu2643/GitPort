import type { Transition } from "motion/react"
import { getSettings } from "./settings"

/** CSS "ease", as GitFiend uses: gentle at both ends, so a late first frame does not show as a jump. Also --ease in style.css. */
export const EASE = [0.25, 0.1, 0.25, 1] as const

/** Things that open take a little longer than things that close. */
export const OPEN: Transition = { duration: 0.26, ease: EASE }
export const CLOSE: Transition = { duration: 0.2, ease: EASE }

/** Stops at once, without bouncing: for things that slide to a new place. */
export const SPRING: Transition = { type: "spring", stiffness: 480, damping: 36, mass: 0.8 }

/** For animations started by hand, which MotionConfig does not reach. */
export function reduceMotion(): boolean {
  const { motion } = getSettings()
  if (motion !== "system") return motion === "off"
  return matchMedia("(prefers-reduced-motion: reduce)").matches
}
