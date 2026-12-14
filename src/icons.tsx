import {
  ArrowDownToLine, ArrowUpFromLine, Check, ChevronDown, FileDiff, GitBranch, GitCommitHorizontal, Maximize2,
  Monitor, Plus, RefreshCw, Search, Server, Trash2, X,
} from "lucide-react"

// From https://lucide.dev
const icons = {
  branch: GitBranch,
  changes: FileDiff,
  check: Check,
  chevron: ChevronDown,
  close: X,
  commits: GitCommitHorizontal,
  computer: Monitor,
  expand: Maximize2,
  fetch: RefreshCw,
  plus: Plus,
  pull: ArrowDownToLine,
  push: ArrowUpFromLine,
  search: Search,
  server: Server,
  trash: Trash2,
}

export function Icon({ name, size = 18 }: { name: keyof typeof icons; size?: number }) {
  const Shape = icons[name]
  return <Shape size={size} aria-hidden />
}
