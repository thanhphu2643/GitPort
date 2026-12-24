import type { Transition } from "motion/react"
import { getSettings } from "./settings"

/** Out fast, settle softly. Also --ease in style.css. */
export const EASE = [0.22, 1, 0.36, 1] as const

/** Things that open take a little longer than things that close. */
export const OPEN: Transition = { duration: 0.22, ease: EASE }
export const CLOSE: Transition = { duration: 0.14, ease: EASE }

/** Stops at once, without bouncing: for things that slide to a new place. */
export const SPRING: Transition = { type: "spring", stiffness: 480, damping: 36, mass: 0.8 }

/** For animations started by hand, which MotionConfig does not reach. */
export function reduceMotion(): boolean {
  const { motion } = getSettings()
  if (motion !== "system") return motion === "off"
  return matchMedia("(prefers-reduced-motion: reduce)").matches
}
