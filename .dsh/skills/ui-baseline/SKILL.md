---
name: ui-baseline
description: Use when building or polishing any CryoKeep UI surface — spacing, hierarchy, typography, interaction, motion, and layout constraints adapted from the UI Skills "baseline-ui" rule set (ibelick/ui-skills, MIT). Apply it before reviewing or changing components, and use it as the checklist for a deslop pass after larger features.
---

# Baseline UI (adapted for CryoKeep)

Vendored and adapted from [ibelick/ui-skills · baseline-ui](https://github.com/ibelick/ui-skills/blob/main/skills/baseline-ui/SKILL.md) (MIT). Upstream is written for Tailwind; this project uses plain CSS with tokens in `DESIGN.md`. Keep the intent, map the mechanism to our stack.

## How to use

- Apply these constraints to any UI work in this repo.
- When reviewing a file, report violations with the exact snippet, a one-sentence reason, and a concrete CSS/JSX fix.

## Components and interaction

- Use the project's existing primitives first (`Modal`, `p-card`, `p-*`, app `button` classes); never mix two primitive systems in one interaction surface.
- Icon-only controls MUST have `aria-label`; decorative icons `aria-hidden`.
- Destructive or irreversible actions MUST use an in-app confirmation dialog (`Modal`), never `window.confirm`/`alert`.
- Errors MUST appear next to the action that failed or in a visible toast; never only at the top of a long page.
- Loading states SHOULD be structural (skeleton rows) or explicit text, not spinners on full pages.
- Use `100dvh` (not `100vh`) and respect `env(safe-area-inset-*)` for fixed bars.
- Never block paste in inputs.

## Typography

- Headings may use `text-wrap: balance`; body paragraphs `text-wrap: pretty`.
- Data and numbers MUST use `font-variant-numeric: tabular-nums` (already global).
- Dense cells SHOULD truncate (`text-overflow: ellipsis`) instead of expanding the row.
- Do not change letter-spacing on UI text unless the design system says so (it does not).

## Animation

- Do not add motion unless it has a purpose (sheet/dialog entrance, state feedback).
- Animate only `transform` and `opacity`; never animate width/height/top/left/margin/padding.
- Interaction feedback MUST stay ≤200ms; easing is ease-out for entrance.
- Respect `prefers-reduced-motion: reduce`.
- No looping animation off-screen; no large blur/backdrop-filter animation.

## Layout

- Keep one fixed z-index scale: page 1 / sticky bar 20 / drawer 100 / dialog 200 / toast 300.
- `size-*` equivalent: use `width` + `height` only when genuinely square; prefer `aspect-ratio`.
- Mobile: primary action reachable without scrolling past content; sheets handle their own internal scroll with a sticky footer.

## Performance

- Never put `will-change` outside an active animation.
- Do not read layout in a loop while writing styles.
- Keep 3D canvases out of re-render loops; reuse the existing Container3D pattern.

## Design

- No gradients, glow, purple/multicolor decoration, or glassmorphism.
- Limit the accent color to one per view (primary blue); one primary button per screen.
- Use `DESIGN.md` tokens before introducing values.
- Empty states MUST have one clear next action.
- Prefer no finding to an unsupported one: every review note cites a concrete rule and code location.
