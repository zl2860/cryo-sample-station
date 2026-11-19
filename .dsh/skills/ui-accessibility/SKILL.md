---
name: ui-accessibility
description: Use when adding or changing buttons, links, inputs, selects, dialogs, menus, tabs, error/validation states, or review accessibility of a CryoKeep screen. Adapted from UI Skills "fixing-accessibility" (ibelick/ui-skills, MIT) to this project's plain-CSS React stack.
---

# Accessibility checklist (adapted for CryoKeep)

Vendored and adapted from [ibelick/ui-skills · fixing-accessibility](https://github.com/ibelick/ui-skills/blob/main/skills/fixing-accessibility/SKILL.md) (MIT). Prefer native HTML; add ARIA only when native semantics cannot express it. Fix critical issues first.

## Priority order

1. **Accessible names** — every interactive control has a name; icon-only buttons use `aria-label`; every input/select is labeled; decorative icons are `aria-hidden`.
2. **Keyboard access** — every action reachable by Tab; visible focus ring (project uses `:focus-visible`); Escape closes dialogs/sheets.
3. **Focus and dialogs** — the existing `Modal` traps focus, restores focus on close, and sets initial focus; reuse it. Opening a dialog must not scroll the page behind it.
4. **Semantics** — native `button`/`a`/`input` over role hacks; `ul`/`ol` for lists; `th` for table headers; don't skip heading levels; `aria-expanded`/`aria-controls` on expandables.
5. **Forms and errors** — errors near the field with `aria-describedby`, `aria-invalid`, required fields announced; disabled submit explains why.
6. **Announcements** — critical errors use `aria-live`/`role="alert"`; loading uses `aria-busy` or status text; toasts are supplementary, not the only channel.
7. **Contrast and states** — text/icon contrast ≥4.5:1; disabled state uses opacity plus text, not color alone; never remove focus outline without replacement.
8. **Media and motion** — meaningful alt text; respect `prefers-reduced-motion`.
9. **Tool boundaries** — minimal changes; don't refactor unrelated code or migrate libraries.

## Project-specific notes

- Mobile sheet/dialog: sticky footer buttons must remain reachable; long content scrolls inside the sheet body, not the page.
- 3D canvas: keep `role="img"` and an `aria-label` that describes the interaction; expose equivalent tap-target lists (`层容量` / `行列表`) for keyboard and screen-reader users.
- Touch targets: ≥44×44px for primary actions, ≥40px for secondary; icon buttons in dense tables may be 32px only if a larger row action exists.
