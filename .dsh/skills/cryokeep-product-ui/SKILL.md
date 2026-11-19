---
name: cryokeep-product-ui
description: Use when changing the CryoKeep / 冻存助手 user interface — the cloud sample-management console (src/Portal.jsx, portal.css), the mobile entry app (src/App.jsx, style.css, entry-modes.css), or the 3D project warehouse (src/Warehouse.jsx, warehouse.css); when writing or reviewing Chinese UI copy; when adding pages, components, or empty/error states; and when checking visual regressions with the local screenshot workflow. It encodes the product design rules in DESIGN.md and the QA loop.
---

# CryoKeep product UI

CryoKeep has two surfaces with deliberately different themes:

- **Cloud console** (`src/Portal.jsx`, `src/Warehouse.jsx`, `portal.css`, `warehouse.css`):
  light, dense, table-first, for lab managers in an office.
- **Entry app** (`src/App.jsx`, `style.css`, `entry-modes.css`): dark, flat, action-first,
  for gloved operators in a cold room.

They share brand, typography, radii and semantic colors, but not the surface color.

## Read first

1. `DESIGN.md` — tokens, copy rules, information architecture, acceptance checklist.
   It is the source of truth; change it before introducing a new visual language.
2. The component(s) you will touch, and their CSS section. Do not restyle app
   selectors from `portal.css` or vice versa.

## Related skills

- `ui-baseline` — spacing/hierarchy/typography/motion constraints (UI Skills baseline-ui, adapted).
- `ui-accessibility` — names, keyboard, focus, dialogs, form errors.
- `ui-motion` — animation and interaction performance.
- `swiftui-ui-patterns` — iOS/SwiftUI patterns for the mobile surfaces (TabView-style tabs,
  grouped lists, sheets, materials, controls); see `docs/IOS-SWIFTUI-ADAPTATION.md`.
- 手机 App 必须有导航教程；新增手机页面时按 iOS 分组列表与胶囊按钮规范实现。

For mobile warehouse work: dialogs/bottom sheets instead of long inline panels, sticky footers,
one primary action per step, `env(safe-area-inset-bottom)`, and keep total page scroll short.

## Hard rules

- No ALL-CAPS English eyebrows, slogans, marketing adjectives, emoji, `✳`, decorative
  heading dots, gradients, glow, glassmorphism, or radii above 10px.
- One primary action per screen. Buttons are verb-object Chinese (`新建样本盒`,
  `导出 CSV`, `去处理`); headings are noun phrases (`概览`, `样本库存`).
- Every empty state has a next step; every error says what happened and what to do.
- Status is always text + color, never color alone.
- Numbers use `font-variant-numeric: tabular-nums` and carry units (`24 管`).
- Keep business logic untouched: no changes to `shared/`, `server/`, `tests/`,
  `scripts/`, store calls, sync/offline behavior, or IndexedDB writes.

## Local QA loop

```sh
npm run build                # required: the QA server serves dist/
npm run qa                   # http://127.0.0.1:8790, demo team data
npm run shots -- --out /tmp/ui --only landing,overview,inventory,record
```

- QA account: `warehouse@cryokeep.example` / `CryoKeep-QA-2026` (see `scripts/qa-server.mjs`,
  re-seed with `npm run qa -- --reset`).
- For iterative work, run the Vite dev server against the QA API instead of rebuilding:
  `API_TARGET=http://127.0.0.1:8790 DEV_PORT=5174 npx vite`, then
  `npm run shots -- --base http://127.0.0.1:5174 --out /tmp/ui --only overview`.
- Screenshots land as PNG; inspect them with an image-reading tool, not by assuming.
  Always check 1440×900 and 390×844, plus a JS-console error check.

## Before reporting done

- `npm test` passes (58+ tests) and `npm run build` succeeds.
- No horizontal overflow or overlap at 390×844; focused entry mode shows only one
  navigation layer (no console sidebar plus app sidebar).
- Update `DESIGN.md` if a token or rule changed, and note unfinished items honestly.
