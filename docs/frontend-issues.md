# Frontend issues: names, causes and fixes

A reference for describing UI problems in GitPort with the usual web terms, so a short report points straight at the cause.
Each entry gives the term, how it looks, why it happens, and what GitPort does about it.

## Rendering pipeline in one line

Every frame the browser may run: **JavaScript → style recalculation → layout (reflow) → paint → composite**.
At 60 Hz a frame has about **16.7 ms**. Anything that pushes a frame past that is a **dropped frame** (jank).
The cheapest changes skip to **composite**: `transform` and `opacity` on their own **compositor layer**.

## Glossary of the problems met so far

| Term | What you see ("khựng", "giật", "lag") | Cause | Fix in GitPort |
| --- | --- | --- | --- |
| **Jank / dropped frame** | Motion stops for a moment, then jumps | A frame took longer than 16.7 ms | Keep the main thread free while animating |
| **Layout thrashing / per-frame reflow** | Opening or closing a commit stutters | Animating `height`, `width`, `top` or `grid-template-rows` makes the browser lay out again on every frame | The card takes its final size at once; only a background layer grows with `transform: scaleY` (the GitFiend approach). Rows slide with `transform: translateY` only. `src/Commits.tsx` `CommitCard`, `.card-back` |
| **Forced synchronous layout at the start of an animation** | The first frame after switching tabs hitches | A class that changes the page width (the sidebar hiding) was set in `useEffect`, after paint, so the reflow landed mid-animation | Set it in `useLayoutEffect`, before paint, in the same frame as the view change. `src/layout.ts` |
| **Re-layout of a `display: none` subtree** | Coming back to Commits hitches | An element hidden with `display: none` loses its layout and is laid out again in full when shown | Keep it laid out but out of sight: `position: absolute; visibility: hidden` (`.content.away`). `src/RepoView.tsx` |
| **Flash of unstyled/unanimated content (FOUC-like flash)** | A view shows at full strength for one frame, then fades in | The entry animation started in `useEffect`, after the first paint | Start it in `useLayoutEffect`. `src/RepoView.tsx` |
| **Stale hover state** | After a commit closes, the row under the pointer stays highlighted, then the highlight jumps about 200 ms later | Rows move under a still pointer; WebKit updates `:hover` only on the next real or synthetic mouse move | While rows slide (`.moving` on the list), hover styles and the ⋮ button are off; they fade in on the right row once it settles. `src/Commits.tsx`, `.moving` |
| **Hover-triggered work during animation** | Small hitches while rows slide | `pointerenter` fired on each row passing under the pointer and started a prefetch over IPC | Prefetch is skipped while `.moving`. `prefetch` in `src/Commits.tsx` |
| **Expensive `backdrop-filter`** | Menus, toasts and dialogs make scrolling or opening heavy | A large blur radius is recomputed on every frame for whatever moves behind it | Blur lowered from 22 px to 8 px (`--glass-blur`); large areas are translucent, not blurred |
| **Exit animation without fade (ghost element)** | A closing card's border lingers over rows sliding up | The leaving element shrank but stayed fully opaque | The closing background also fades to `opacity: 0` |
| **Layer promotion flash (late compositing layers)** | The whole commit graph disappears for one frame as a commit opens or closes ("nháy màn hình") | A `transform` transition promotes each sliding row to its own compositing layer when it starts; the new layers are painted a frame late, so their SVG is missing for that frame | The layers exist before the slide starts: the kept commit list always (`.content.kept`), the rows from just before a move (`.primed`, see Layer memory) |
| **Desynchronized animation tracks (mixed clocks and easings)** | Opening or closing a commit feels like a hitch ("khựng") though every frame is on time | Pieces of one motion ran with different durations, curves and engines (CSS transition, Web Animations, framer-motion), so they drifted apart; a sharp ease-out curve put half the travel in the first 50 ms, so one late first frame showed as a jump | One clock: every piece takes `MOVE` = 300 ms on CSS `ease` (`--move`), as GitFiend does. `stretch()` in `src/Commits.tsx` |
| **Heavy exit (content kept alive while leaving)** | Closing a commit stutters at its first frame | The closing card kept its whole content mounted and painted while it shrank | On close the content is removed at once; only an empty background (`CardGhost`) folds up and fades |
| **Double open (animating to an estimate, then to the real size)** | A card opens, then adjusts | The card started moving at a guessed height and again when measured | The card reports its height in a layout effect; nothing animates until it has (`ready`) |
| **List-wide style recalculation** | First frame of a close is long while script time is 1-3 ms | A class toggled on the list (`.folding`) restyled every row under it | No state class on the list for timing; hover is muted only for rows after `.pivot` |
| **Virtualizer re-measure on open/close** | Every row draws again when a commit opens | The virtual list library re-measured all items for one changed height | Row positions are plain arithmetic (36 px rows plus the open card); the window of rows moves in steps of 6 rows |
| **Expensive polling (untracked-files walk)** | The app and the machine feel heavy while a large repo is open | `git status --untracked-files=all` walks the whole working tree (2.4 s in a 63k-file repo) and ran on every 3 s poll | The core checks tracked files on every status (0.2 s) and reuses the last untracked walk, repeating it behind after 10 times what it took (30 s at most), at once on window focus (`fresh`) and after any action. `core/src/status.rs` |
| **Layer memory (permanent `will-change`)** | High graphics memory for a list | Every commit row kept its own compositing layer all the time | Rows are promoted just before a move (`.primed`: on pointer down, or two frames ahead of a change without a press) and demoted after it. `prime()` in `src/Commits.tsx` |
| **Render throttling of an occluded window** | In tests, a covered window shows animations stuck halfway | macOS/WebKit stops producing frames for a window that is fully covered; CSS transitions and Web Animations pause | Not a bug. Test animations with the window visible |
| **Flex item min-content overflow** | A long diff line widens the whole view; it cannot be scrolled to the end | A flex item defaults to `min-width: auto`, so it never shrinks below its content and pushes past the window | `min-width: 0` on the flex item (`.split`) so the overflow scrolls inside `.diff` |
| **Wrong measured content width** | Horizontal scroll stops before the end of the line | Width counted in characters treated a tab as 1 column, but `tab-size: 4` draws up to 4 | Count columns with tab stops and wide (CJK, emoji) letters as 2. `columns()` in `src/util.ts` |
| **Overlay scrollbar** | No scrollbar to drag with a mouse | macOS hides scrollbars until scrolling | Styled `::-webkit-scrollbar` on `.diff`, always shown |

## Not yet fixed

- **Long task when opening Changes**: in a recording, switching to Changes with 23 files dropped every other frame (about 30 fps). The likely cost is mounting the file list and syntax-highlighting the first diff in the same frame. A fix would defer the diff (render the list first, highlight in the next frame or in idle time).
- **Occasional single dropped frame while rows slide**, about 16 ms. No single cause found; system load (WindowServer near 40 % CPU) and screen recording at 3420×2214, 60 fps both add to it.

## How to report a problem so the cause is clear

- Name the **action**: open / close a commit, switch tab, open the files view, scroll, open a menu.
- Name the **symptom**: *dropped frames during the slide*, *a jump at the end*, *a flash before the fade*, *stale hover*, *content cut off*.
- Say whether the window was **in front** and whether the **system was busy**.
- A screen recording helps most: it can be read frame by frame to find where the stall is.

## Rules that keep animations smooth

1. Animate only `transform` and `opacity`.
2. Never animate `height`, `width`, `top`, `left`, `margin` or `grid-template-*`.
3. Change layout (classes that move or resize the page) in `useLayoutEffect`, before paint, never mid-animation.
4. Keep views that are left and come back to laid out (`visibility: hidden`), not `display: none`.
5. Keep blur radii small and blur only small floating layers.
6. Do no network, IPC or large React updates while something is animating.
7. Everything that moves together uses one duration and one curve (300 ms, CSS `ease`), and one engine: CSS transitions or Web Animations, not framer-motion.
8. What leaves the screen is made cheap first: drop its content, animate an empty shell.
9. Measure with numbers before changing anything: frame deltas from a `requestAnimationFrame` loop tell dropped frames apart from motion that only looks wrong.
