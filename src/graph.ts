import type { Commit } from "./api"

export interface Line {
  from: number
  to: number
  color: string
}

export interface GraphRow {
  lane: number
  color: string
  /** Lines in the top half (row edge to dot) and the bottom half (dot to row edge). */
  top: Line[]
  bottom: Line[]
}

/**
 * Gives every commit a lane. `commits` are newest first. A line has the colour of the
 * commit it starts from, going down.
 */
export function layoutGraph(commits: Commit[], colorOf: (c: Commit) => string): { rows: GraphRow[]; lanes: number } {
  const rowOf = new Map(commits.map((c, i) => [c.id, i]))
  // Each lane waits for the commit with this id.
  const lanes: ({ id: string; color: string } | null)[] = []
  const rows: GraphRow[] = []
  let width = 1

  const freeLane = () => {
    const free = lanes.indexOf(null)
    return free === -1 ? lanes.length : free
  }

  commits.forEach((commit, row) => {
    const color = colorOf(commit)
    const waiting = lanes.findIndex(l => l?.id === commit.id)
    const lane = waiting === -1 ? freeLane() : waiting

    const top: Line[] = []
    const bottom: Line[] = []
    lanes.forEach((l, i) => {
      if (!l) return
      if (l.id === commit.id) {
        top.push({ from: i, to: lane, color: l.color })
        lanes[i] = null
      } else {
        top.push({ from: i, to: i, color: l.color })
        bottom.push({ from: i, to: i, color: l.color })
      }
    })

    // Older parents may not be loaded yet.
    const parents = commit.parents.filter(id => (rowOf.get(id) ?? -1) > row)
    parents.forEach((id, n) => {
      const existing = n === 0 ? -1 : lanes.findIndex(l => l?.id === id)
      const to = existing !== -1 ? existing : n === 0 && !lanes[lane] ? lane : freeLane()
      if (existing === -1) lanes[to] = { id, color }
      bottom.push({ from: lane, to, color })
    })

    width = Math.max(width, lanes.length, lane + 1)
    while (lanes.length && !lanes[lanes.length - 1]) lanes.pop()
    rows.push({ lane, color, top, bottom })
  })

  return { rows, lanes: width }
}
