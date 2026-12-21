import { describe, expect, it } from "vitest"
import { columns } from "./util"

describe("columns", () => {
  it("counts plain letters", () => expect(columns("abc")).toBe(3))
  it("moves a tab to the next stop", () => {
    expect(columns("\tx")).toBe(5)
    expect(columns("ab\tx")).toBe(5)
    expect(columns("\t\treturn err")).toBe(18)
  })
  it("counts wide letters twice", () => expect(columns("漢字")).toBe(4))
  it("counts Vietnamese letters once", () => expect(columns("Kiểm đếm")).toBe(8))
})
