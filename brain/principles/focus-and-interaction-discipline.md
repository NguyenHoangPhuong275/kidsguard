# Focus and Interaction Discipline

- **Reset mouse focus, preserve keyboard focus:** Keep `:focus { outline: none; }` before `:focus-visible { outline: 2px solid var(--kds-focus-ring); outline-offset: 2px; }` in `client/src/styles/base.css` so mouse clicks on SVG `<g tabIndex={0}>` never paint UA outlines.
- **Single flush focus ring:** On `.kds-input`, `.kds-select-menu__trigger`, `.kds-child-menu__trigger`, and `.kds-account-menu__trigger`, never draw concentric double boxes; fuse into one flush ring (`border-color: var(--kds-focus-ring); outline: 2px solid var(--kds-focus-ring); outline-offset: 0; box-shadow: none;`).
- **Component-scoped focus rings:** Suppress outer outlines on SVG `<g>` (style inner `<rect>` in `usage-chart.css` / `daily-heatmap.css`) and `.kds-switch` (style `.kds-switch__track`); keep `.kds-card { overflow: visible }` so `.kds-table-wrap[tabIndex=0]` inset focus outlines never clip.
- **Zero native `<select>` — portaled `<SelectMenu>`, `<ChildMenu>`, `<AccountMenu>`:**
  - Portal all floating menus to `document.body` (`createPortal`) at `--kds-z-popover` (`140`) with `getBoundingClientRect()` viewport clamping (`left >= margin`, `right <= vw - margin`, auto flip-up) so overflow containers or wrapped toolbars never clip panels.
  - Handle `Escape` in **capture phase** (`addEventListener('keydown', ..., true)` with `preventDefault()`, `stopPropagation()`, and `stopImmediatePropagation()`) so pressing `Escape` inside a modal dropdown closes only the dropdown and never closes the parent `<Dialog>` or `<Sidebar>`.
  - Track `openedViaKeyboardRef`: only return focus to the trigger if keyboard-opened or focus moved inside the panel; blur trigger on mouse toggle/select/outside click to eliminate stuck `:focus-visible` rings.
  - Close popovers on route change (`RouteCloseWatcher` / `location.pathname`), `resize`, and external `scroll` (ignoring scroll inside the listbox itself); add `onMouseDown={(e) => e.preventDefault()}` on non-interactive panel headers/dividers; clamp/reset `activeIndex`; apply `inert` immediately during exit (`150ms`).
  - Expose `id` and `value` on `<SelectMenu>`'s labelled `<button role="combobox">` so form `<label htmlFor>` and DOM `.value` contracts stay intact.
- **Portaled `<Dialog>` & `<ConfirmDialog>` (`Dialog.jsx`):**
  - Portal to `document.body` (`--kds-z-dialog: 100`) so transforming ancestors never trap `position: fixed`.
  - Key scroll-lock/focus effect strictly to `[open]` (track `busy` via `busyRef`), compensate `document.body` `padding-right` by `window.innerWidth - document.documentElement.clientWidth`, skip focusing `<input type="checkbox">` / `radio` on mount (fall back to `dialogRef.current` `tabIndex={-1}`, never `×`), and guard `Escape` with `e.defaultPrevented`.
  - When `busy={true}` disables all buttons (`nodes.length === 0`), intercept `Tab` with `e.preventDefault(); container.focus();`.
  - Snapshot `title`/`footer`/`children`/`size`/`tone` into `snapshotRef` while open and render the snapshot during `180ms` closing (`inert`, no `role`/`aria-modal`) so `ConfirmDialog` never flashes blank text when parent clears target state.
- **Mobile slide-over drawer (`Sidebar.jsx`, `<= 1040px`):**
  - Auto-close on `matchMedia('(min-width: 1041px)')` + `resize` + route change so widening to desktop never freezes `body.style.overflow = 'hidden'`.
  - Expose `role="dialog" aria-modal="true"` when open, set `inert` + `aria-hidden` when closed, trap `Tab`, focus `<aside tabIndex={-1}>` (never `×`), compensate scrollbar width on scroll-lock, and call `onCloseMobile()` before `onLogout()`.
- **Forms:** Always set `noValidate` on `<form>` in `ChildFormDialog`, `RuleFormDialog`, and `Settings` so OS popups never override Vietnamese error banners, and reset modal form state synchronously by open/entity key (zero 1-frame stale flash).
