import hljs from "highlight.js/lib/common"

const EXTRA: Record<string, string> = { vue: "xml", svelte: "xml", mjs: "javascript", cjs: "javascript", mts: "typescript", cts: "typescript", dockerfile: "bash", env: "ini" }

export function languageOf(file: string): string | undefined {
  const name = file.slice(file.lastIndexOf("/") + 1).toLowerCase()
  const ext = name.slice(name.lastIndexOf(".") + 1)
  const language = EXTRA[ext] ?? ext
  return hljs.getLanguage(language) ? language : undefined
}

/** Colours one line. Diffs show fragments, so strings or comments over many lines are not tracked. */
export const highlight = (text: string, language: string) =>
  hljs.highlight(text, { language, ignoreIllegals: true }).value
