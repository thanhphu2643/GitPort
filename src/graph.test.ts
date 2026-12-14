import { expect, test } from "vitest"
import type { Commit } from "./api"
import { layoutGraph } from "./graph"

const commit = (id: string, ...parents: string[]) => ({ id, parents }) as unknown as Commit
const layout = (...commits: Commit[]) => layoutGraph(commits, c => c.id)

test("a straight history stays in one lane", () => {
  const { rows, lanes } = layout(commit("c", "b"), commit("b", "a"), commit("a"))
  expect(lanes).toBe(1)
  expect(rows.map(r => r.lane)).toEqual([0, 0, 0])
  expect(rows[1].top).toEqual([{ from: 0, to: 0, color: "c" }])
  expect(rows[2].bottom).toEqual([])
})

test("a merge opens a lane that joins again at the common parent", () => {
  const { rows, lanes } = layout(commit("m", "b", "x"), commit("x", "a"), commit("b", "a"), commit("a"))
  expect(lanes).toBe(2)
  expect(rows.map(r => r.lane)).toEqual([0, 1, 0, 0])
  expect(rows[3].top.map(l => [l.from, l.to])).toEqual([[0, 0], [1, 0]])
})

test("every line continues in the next row", () => {
  const { rows } = layout(
    commit("z", "a"), commit("m", "b", "x", "y"), commit("y", "a"), commit("b", "a"), commit("x", "y0"), commit("a"),
  )
  rows.slice(1).forEach((row, i) => {
    const ends = new Set(rows[i].bottom.map(l => l.to))
    expect(new Set(row.top.map(l => l.from))).toEqual(ends)
  })
})

test("a parent listed above its child is ignored", () => {
  const { rows } = layout(commit("a"), commit("b", "a"))
  expect(rows[1].bottom).toEqual([])
})
