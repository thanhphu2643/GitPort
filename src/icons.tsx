import {
  ArrowDownToLine, ArrowUpFromLine, Check, ChevronDown, ChevronsUpDown, CircleAlert, CircleCheck, CopyPlus, FileDiff, FolderOpen, GitBranch, GitCommitHorizontal, Maximize2,
  Monitor, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Search, Server, Trash2, X,
} from "lucide-react"

// From https://lucide.dev
const icons = {
  alert: CircleAlert,
  branch: GitBranch,
  changes: FileDiff,
  check: Check,
  chevron: ChevronDown,
  clone: CopyPlus,
  close: X,
  commits: GitCommitHorizontal,
  computer: Monitor,
  done: CircleCheck,
  expand: Maximize2,
  fetch: RefreshCw,
  folder: FolderOpen,
  hide: PanelLeftClose,
  plus: Plus,
  pull: ArrowDownToLine,
  push: ArrowUpFromLine,
  search: Search,
  server: Server,
  show: PanelLeftOpen,
  trash: Trash2,
  updown: ChevronsUpDown,
}

export function Icon({ name, size = 18 }: { name: keyof typeof icons; size?: number }) {
  const Shape = icons[name]
  return <Shape size={size} aria-hidden />
}
