---
name: ui-motion
description: Use when adding or reviewing animation, transitions, sheets/dialogs, scroll-linked effects, or when a CryoKeep interaction feels janky. Adapted from UI Skills "fixing-motion-performance" (ibelick/ui-skills, MIT) to this project's plain-CSS + React stack.
---

# Motion and interaction performance (adapted for CryoKeep)

Vendored and adapted from [ibelick/ui-skills · fixing-motion-performance](https://github.com/ibelick/ui-skills/blob/main/skills/fixing-motion-performance/SKILL.md) (MIT).

## Never

- Don't animate layout properties (`width`, `height`, `top`, `left`, `margin`, `padding`, `grid-template-*`).
- Don't drive animation from `scrollY` / scroll events; use CSS `animation-timeline` or IntersectionObserver if ever needed.
- No `requestAnimationFrame` loop without a stop condition; pause when off-screen.
- Don't mix animation systems (CSS transitions + JS style writes) on the same property.

## Prefer

- `transform` and `opacity` only for motion.
- One-shot entrance feedback (sheet/dialog) instead of continuous motion.
- ≤200ms for interaction feedback; ease-out for entrance, ease-in for exit.
- Respect `prefers-reduced-motion: reduce` by disabling non-essential motion.
- Blur/filter only on small, short-lived surfaces; never continuous.
- `will-change` only during an animation, removed after.

## Project notes

- The 3D warehouse uses a render loop from `three.js`; do not add React state updates inside the loop.
- Bottom sheets should animate `transform: translateY()` + opacity, keep the page behind scroll-locked, and restore scroll/focus on close.
- Prefer the existing `Modal` component for dialogs; it already handles focus and Escape.
