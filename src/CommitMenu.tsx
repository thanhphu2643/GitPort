import { Menu } from "@base-ui/react/menu"
import { useState, type ReactNode } from "react"
import { git, type Commit, type Repo, type RepoStatus, type ResetMode } from "./api"
import { draftKey, getDraft, setDraft } from "./drafts"
import { ConfirmDialog, MessageDialog, NewRefDialog } from "./Dialogs"
import { useAction, useToast } from "./hooks"
import { Icon } from "./icons"

/** A ⋮ button with a menu. */
export function MoreMenu({ label, disabled, children }: { label: string; disabled?: boolean; children: ReactNode }) {
  return (
    <Menu.Root>
      <Menu.Trigger className="icon" data-tip={label} aria-label={label} disabled={disabled}><Icon name="more" size={16} /></Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="layer" align="end" sideOffset={6} collisionPadding={8}>
          <Menu.Popup className="menu">{children}</Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

export function Item({ icon, danger, disabled, onClick, children }: {
  icon: Parameters<typeof Icon>[0]["name"]
  danger?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Menu.Item className={`menu-item ${danger ? "danger" : ""}`} disabled={disabled} onClick={onClick}>
      <Icon name={icon} size={15} /><span className="menu-text">{children}</span>
    </Menu.Item>
  )
}

/** Quick actions on all the changes, from the top of the commit list. */
export function ChangesMenu({ repo, count }: { repo: Repo; count: number }) {
  const action = useAction(repo)
  const files = `${count} ${count === 1 ? "file" : "files"}`
  const putAway = (name: string, run: typeof git.stash) => action.run({
    name,
    run: async () => {
      const { text, commit } = await run(repo)
      return { text, undo: () => git.unstash(repo, commit) }
    },
  })
  return (
    <MoreMenu label="More actions" disabled={action.running}>
      <Item icon="stash" onClick={() => putAway(`Stash ${files}`, git.stash)}>Stash all changes</Item>
      <Item icon="discard" danger onClick={() => putAway(`Discard ${files}`, git.discard)}>Discard all changes</Item>
    </MoreMenu>
  )
}

const RESETS: { mode: ResetMode; title: string; text: string }[] = [
  { mode: "soft", title: "Keep the changes staged", text: "--soft" },
  { mode: "mixed", title: "Keep the changes in the files", text: "--mixed" },
  { mode: "hard", title: "Throw the changes away", text: "--hard" },
]

/** What can be done with a commit, or with a stash. */
export function CommitMenu({ repo, commit, status, onShowAuthor }: {
  repo: Repo
  commit: Commit
  status: RepoStatus
  onShowAuthor: (author: string) => void
}) {
  const action = useAction(repo)
  const toast = useToast()
  const [dialog, setDialog] = useState<"branch" | "tag" | "hard" | "message" | "undo">()
  const short = commit.id.slice(0, 7)
  const subject = commit.message.split("\n")[0]
  const here = status.branch ?? "HEAD"
  const isHead = commit.id === status.head
  const blocked = action.running || status.merging
  const oldHead = status.head
  const oldBranch = status.branch

  const reset = (mode: ResetMode) => {
    setDialog(undefined)
    action.run({
      name: `Reset ${here} to ${short}`,
      run: () => git.reset(repo, commit.id, mode),
      undo: oldHead ? () => git.reset(repo, oldHead, mode) : undefined,
    })
  }
  // The last commit can be changed; once pushed, the remote needs a force push to follow.
  const pushed = !!status.upstream && status.ahead === 0
  const PUSHED = `This commit is already on ${status.upstream}: after this, pushing needs a force push.`
  const parent = commit.parents[0]
  const key = draftKey(repo)
  const undoCommit = () => {
    setDialog(undefined)
    action.run({
      name: `Undo commit ${short}`,
      // Its message goes back to the commit box, so committing again is one click.
      run: async () => {
        const out = await git.reset(repo, parent, "soft")
        if (!getDraft(key).trim()) setDraft(key, commit.message.trim())
        return out
      },
      undo: async () => {
        const out = await git.reset(repo, commit.id, "soft")
        if (getDraft(key) === commit.message.trim()) setDraft(key, "")
        return out
      },
    })
  }
  const reword = (message: string) => {
    setDialog(undefined)
    action.run({
      name: "Edit commit message",
      run: () => git.reword(repo, message),
      undo: () => git.reset(repo, commit.id, "soft"),
    })
  }

  const copy = () => void navigator.clipboard.writeText(commit.id).then(() => toast("Hash copied"))

  return (
    <>
      <MoreMenu label="More actions">
        {commit.stash ? <>
          <Item icon="apply" disabled={blocked} onClick={() => action.run({ name: `Unstash ${commit.stash}`, run: () => git.unstash(repo, commit.id) })}>Unstash</Item>
          <Item icon="apply" disabled={blocked} onClick={() => action.run({ name: `Apply ${commit.stash}`, run: () => git.applyStash(repo, commit.id) })}>Apply stash, keep it</Item>
          <Item icon="trash" danger disabled={action.running} onClick={() => action.run({
            name: `Drop ${commit.stash}`,
            run: () => git.dropStash(repo, commit.id),
            undo: () => git.restoreStash(repo, commit.id, subject),
          })}>Drop stash</Item>
          <Menu.Separator className="menu-line" />
          <Item icon="branch" disabled={action.running} onClick={() => setDialog("branch")}>Create branch here…</Item>
          <Item icon="copy" onClick={copy}>Copy hash</Item>
        </> : <>
          {isHead && <>
            <Item icon="edit" disabled={blocked} onClick={() => setDialog("message")}>Edit commit message…</Item>
            <Item icon="undo" disabled={blocked || !parent} onClick={() => (pushed ? setDialog("undo") : undoCommit())}>Undo commit</Item>
            <Menu.Separator className="menu-line" />
          </>}
          <Item icon="branch" disabled={action.running} onClick={() => setDialog("branch")}>Create branch here…</Item>
          <Item icon="tag" disabled={action.running} onClick={() => setDialog("tag")}>Create tag here…</Item>
          <Menu.Separator className="menu-line" />
          <Item icon="cherry" disabled={blocked || isHead} onClick={() => action.run({ name: `Cherry-pick ${short} onto ${here}`, run: () => git.cherryPick(repo, commit.id) })}>
            Cherry-pick onto {here}
          </Item>
          <Item icon="revert" disabled={blocked} onClick={() => action.run({ name: `Revert ${short}`, run: () => git.revert(repo, commit.id) })}>Revert changes in this commit</Item>
          <Menu.SubmenuRoot>
            <Menu.SubmenuTrigger className="menu-item" disabled={blocked || isHead}>
              <Icon name="reset" size={15} /><span className="menu-text">Reset {here} to here</span><span className="submenu-arrow"><Icon name="chevron" size={14} /></span>
            </Menu.SubmenuTrigger>
            <Menu.Portal>
              <Menu.Positioner className="layer" sideOffset={4} collisionPadding={8}>
                <Menu.Popup className="menu">
                  {RESETS.map(r => (
                    <Menu.Item key={r.mode} className={`menu-item ${r.mode === "hard" ? "danger" : ""}`}
                      onClick={() => (r.mode === "hard" && status.files.length ? setDialog("hard") : reset(r.mode))}>
                      <span className="menu-text">{r.title}</span><kbd>{r.text}</kbd>
                    </Menu.Item>
                  ))}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.SubmenuRoot>
          <Item icon="detach" disabled={blocked || isHead} onClick={() => action.run({
            name: `Switch to ${short}`,
            run: () => git.detach(repo, commit.id),
            undo: oldBranch ? () => git.switch(repo, oldBranch) : undefined,
          })}>Switch to this commit</Item>
          <Menu.Separator className="menu-line" />
          <Item icon="user" onClick={() => onShowAuthor(commit.author)}>Show all commits by {commit.author}</Item>
          <Item icon="copy" onClick={copy}>Copy hash</Item>
        </>}
      </MoreMenu>
      {(dialog === "branch" || dialog === "tag") && (
        <NewRefDialog kind={dialog} at={short} onClose={() => setDialog(undefined)} onCreate={(name, { switchTo, message }) => {
          setDialog(undefined)
          action.run(dialog === "branch"
            ? { name: `Create ${name}`, run: () => git.createBranch(repo, name, commit.id, switchTo) }
            : { name: `Tag ${short} as ${name}`, run: () => git.createTag(repo, name, commit.id, message) })
        }} />
      )}
      {dialog === "message" && (
        <MessageDialog message={commit.message} warning={pushed ? PUSHED : undefined} onClose={() => setDialog(undefined)} onSave={reword} />
      )}
      {dialog === "undo" && (
        <ConfirmDialog title={`Undo commit ${short}?`} button="Undo commit"
          text={`Its changes go back to Changes, staged, with its message. ${PUSHED}`}
          onClose={() => setDialog(undefined)} onConfirm={undoCommit} />
      )}
      {dialog === "hard" && (
        <ConfirmDialog title={`Reset ${here} to ${short}?`} button="Reset and throw away"
          text={`The ${status.files.length} changed ${status.files.length === 1 ? "file" : "files"} in the working tree will be lost. Undo brings back the commits, not these changes.`}
          onClose={() => setDialog(undefined)} onConfirm={() => reset("hard")} />
      )}
    </>
  )
}
