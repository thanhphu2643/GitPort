import { expect, test } from "vitest"
import { nextZoom } from "./zoom"

test("zoom steps, stops at the ends and resets", () => {
  expect(nextZoom(1, "=")).toBe(1.1)
  expect(nextZoom(1, "+")).toBe(1.1)
  expect(nextZoom(1, "-")).toBe(0.9)
  expect(nextZoom(2, "+")).toBe(2)
  expect(nextZoom(0.6, "-")).toBe(0.6)
  expect(nextZoom(1.75, "0")).toBe(1)
  expect(nextZoom(1, "a")).toBeUndefined()
})
