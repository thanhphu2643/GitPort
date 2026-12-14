import { Menu } from "@base-ui/react/menu"
import { LOCAL, type Host, type Repo } from "./api"
import { Icon } from "./icons"
import { baseName, isMac, sameRepo, shortPath } from "./util"

export type MenuAction = "open" | "clone" | "create"

/** The name of the open repo; a click lists all repos and ways to get more. */
export function RepoMenu({ hosts, selected, onSelect, onClose, onAction }: {
  hosts: Host[]
  selected: Repo | null
  onSelect: (repo: Repo) => void
  onClose: (repo: Repo) => void
  onAction: (action: MenuAction) => void
}) {
  const keys = isMac ? { open: "⌘O", clone: "⌘N", create: "⇧⌘N" } : { open: "Ctrl+O", clone: "Ctrl+N", create: "Ctrl+Shift+N" }
  const withRepos = hosts.filter(h => h.repos.length)

  return (
    <Menu.Root>
      <Menu.Trigger className="crumb repo-crumb" data-tip={selected?.path}>
        <b>{selected ? baseName(selected.path) : "Choose a repo"}</b>
        <Icon name="updown" size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="layer" align="start" sideOffset={6} collisionPadding={8}>
          <Menu.Popup className="menu repo-menu">
            <div className="menu-scroll">
              {withRepos.map(h => (
                <Menu.Group key={h.id}>
                  {(withRepos.length > 1 || h.id !== LOCAL) && <Menu.GroupLabel className="menu-label">{h.id === LOCAL ? "This computer" : h.address}</Menu.GroupLabel>}
                  {h.repos.map(path => {
                    const repo = { host: h.id, path }
                    return (
                      <Menu.Item key={path} className="menu-item" onClick={() => onSelect(repo)}>
                        <span className="menu-text">{shortPath(path, h.home)}</span>
                        {sameRepo(repo, selected) && <Icon name="check" size={15} />}
                      </Menu.Item>
                    )
                  })}
                </Menu.Group>
              ))}
            </div>
            {withRepos.length > 0 && <Menu.Separator className="menu-line" />}
            <Menu.Item className="menu-item" onClick={() => onAction("open")}><Icon name="folder" size={15} /><span className="menu-text">Open a repo…</span><kbd>{keys.open}</kbd></Menu.Item>
            <Menu.Item className="menu-item" onClick={() => onAction("clone")}><Icon name="clone" size={15} /><span className="menu-text">Clone a repo…</span><kbd>{keys.clone}</kbd></Menu.Item>
            <Menu.Item className="menu-item" onClick={() => onAction("create")}><Icon name="plus" size={15} /><span className="menu-text">Create a repo…</span><kbd>{keys.create}</kbd></Menu.Item>
            {selected && <>
              <Menu.Separator className="menu-line" />
              <Menu.Item className="menu-item" onClick={() => onClose(selected)}><Icon name="close" size={15} /><span className="menu-text">Close {baseName(selected.path)}</span></Menu.Item>
            </>}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
