# UI Skills 基线独立审查 · 2026-11

> 只读审查报告。审查对象是 QA 环境实际运行的构建，不做任何代码/配置/测试改动。
> 唯一新增文件：本报告（截图与 JSON 探针放在 gitignore 的 `artifacts/` 下）。

## 0. 审查元信息（审的是哪个版本）

| 项 | 值 |
| --- | --- |
| 审查时间 | 2026-11-19 12:22–12:46（Asia/Shanghai） |
| 运行版本 | `dist/` 构建于 **2026-11-19 12:14:08**（服务 8790 与本次审查用的临时端口 8799 指向同一 `dist/`） |
| git HEAD | `43859b6 fix: visible offline errors and mobile warehouse polish`；工作树当时另有未提交改动（`src/Warehouse.jsx`、`src/Container3D.jsx`、`src/warehouse.css`、`shared/warehouse.mjs` 等），其中 `src/Warehouse.jsx` 在 12:27 仍被「弹层版」任务修改 |
| 重要提醒 | **运行构建滞后于当前源码**：运行版缺少 `src/Warehouse.jsx` 中已加入的移动端 `w-mobilebar` / 顺序安放 Sheet / 容器 Designer Sheet（见 `docs/WAREHOUSE-MOBILE-SHEETS.md`）。因此本报告对仓库模块按「运行版现象 + 当前源码复核」处理：运行版独有、但当前源码已修的现象不列入问题清单（见 §5）。 |
| 数据 | 隔离副本 `.data/qa-audit`（12:22 从 `.data/qa` 用 `sqlite3 .backup` 复制），临时端口 8799；**未重启 8790/8788**，原始数据未改动。审查中只在副本里新建了若干测试盒（`审查盒-*`/`测量盒-*`/`相机盒-*`/`触控盒-*`）。 |
| 浏览器 | `playwright-core`（`/opt/homebrew/lib/node_modules/openclaw/node_modules`）+ chromium-1217（`~/Library/Caches/ms-playwright`），headless |
| 视口 | 手机 390×844 @2x（`isMobile:true, hasTouch:true`）、桌面 1440×900 @1x；locale zh-CN |
| 账号 | warehouse@cryokeep.example / CryoKeep-QA-2026；运营后台令牌 CryoKeep-Operator-2026 |
| 截图目录 | `artifacts/ui-audit-2026-11/`（51 张，见 §6 索引） |
| 规则来源 | `.dsh/skills/ui-baseline/SKILL.md`、`.dsh/skills/ui-accessibility/SKILL.md`、`.dsh/skills/ui-motion/SKILL.md`（均为 ibelick/ui-skills MIT 的项目适配版）、`DESIGN.md`（v2，2026-11） |

**方法**：真实登录 → 逐屏操作 → 截图 + 在页面内用 `getBoundingClientRect`/`getComputedStyle`/DOM 查询采集触控目标尺寸、滚动高度、元素顺序、ARIA 属性、z-index、过渡属性与时长；再对照三个 SKILL 与 DESIGN.md 逐条判定；最后回源码定位到 `文件:行号`。所有数值均为实测，不是代码推断。

---

## 1. 分级总览

| 级别 | 数量 | 含义 |
| --- | --- | --- |
| P1 | 3 | 直接妨碍核心任务（冷库单手录入 / 移动端管理），或与 DESIGN 硬性要求正面冲突 |
| P2 | 10 | 明显违反 ui-baseline / ui-accessibility / ui-motion / DESIGN 条目，影响效率或可访问性 |
| P3 | 9 | 一致性、可维护性或小范围体验问题，可随迭代修 |
| 合计 | 22 | 控制在 30 条以内，只保留有截图/实测证据的条目 |

---

## 2. P1（必修）

### P1-1 手机录入页：主操作行排在盒图和结果条之后，首屏不可达
- **页面**：录入 App（embedded 专注模式），390×844，有当前盒
- **文件:行号**：`src/App.jsx:190`（`[mapOpen, setMapOpen] = useState(true)`）、`src/App.jsx:790`（`.scan-action-row`）、`src/style.css:2803`（`@media (max-width:760px)`）、`src/style.css:2832/2835/2838`（`order:6/7/8`）
- **现象**：手机端 flex 排序是「盒图(6) → 结果条(7) → 空标签/撤销/手动输入(8)」。实测有盒录入页文档高 **1360px**，`.scan-action-row` 的 rect 为 `top:1173 / bottom:1217`（视口 844，scrollY=0），即最常用的「空标签 / 撤销上一管 / 手动输入」要向下滚 **373–516px** 才能点到；而默认展开的盒图独占 **468px**（`.box-map` 557→1025）。把盒图收起后文档降到 933px，操作行才勉强出现在首屏底部（截图 `m10`）。
- **违反**：`ui-baseline` §Layout「Mobile: primary action reachable without scrolling past content」；`DESIGN.md` §5.2 顺序（4 识别结果条 → 5 主操作行 → 7 盒图）；§7「每个页面只有一个主操作，视觉权重明显」。戴手套、单手、冷库光线差是 DESIGN §1 的核心场景，滚动 1.5 屏去点「撤销」不成立。
- **修复（class/JSX 级）**：在 `@media (max-width: 760px)` 内改排序，与 DESIGN 对齐：
  ```css
  .scan-body .scan-map  { order: 8; }
  .scan-body .scan-info { order: 6; }
  .scan-body .scan-action-row { order: 7; }
  ```
  并把盒图默认收起（仅手机）：
  ```jsx
  const [mapOpen, setMapOpen] = useState(
    () => !window.matchMedia("(max-width: 760px)").matches,
  );
  ```
  更稳的做法：把 `.scan-action-row` 移出 `.scan-body`，做成相机下方的 48px 固定行（`position: sticky; bottom: calc(56px + env(safe-area-inset-bottom))`），保证任何滚动位置都能撤销。

### P1-2 手机云平台触控目标普遍只有 28–32px
- **页面**：手机云平台（概览/库存/成员/仓库），390×844
- **文件:行号**：`src/portal.css:55`（`.portal button { min-height:32px }`）、`src/portal.css:169`（`.p-icon-btn` 28×28）、`src/portal.css:756`（`.p-menu` 28×28）、`src/portal.css:143-157`（`.p-link { min-height:0; padding:0; font-size:12px }`）、`src/warehouse.css:562`（`.w-3d-buttons button { height:28px }`）
- **现象（实测 rect）**：菜单 28×28、刷新 28×28、**「开始录入」主操作 96×32**、`新建项目/项目设置/归集已有样本盒/添加容器/修改布局` 106×32、3D 工具条 8 个按钮 62–133×**28**、`select` 28–32 高、「定位并移出」78×28、待安放复选框 16×16。
- **违反**：`ui-accessibility` 项目备注「Touch targets: ≥44×44px for primary actions, ≥40px for secondary」；`DESIGN.md` §6「每个页面必须同时通过 1440×900 与 390×844 视口检查」。
- **修复（一个 media query 块）**：
  ```css
  @media (max-width: 760px) {
    .portal button, .portal .p-primary, .portal .p-secondary,
    .portal .p-topbar-primary { min-height: 40px; }
    .portal .p-menu, .portal .p-icon-btn { width: 40px; height: 40px; min-height: 40px; }
    .portal .p-topbar { height: 60px; }
    .portal .p-link { min-height: 32px; padding: 0 6px; }
    .warehouse .w-3d-buttons button { height: 40px; min-height: 40px; }
    .w-checklist > label { min-height: 44px; } /* 复选框保持 16px，整行可点 */
  }
  ```

### P1-3 项目仓库：同屏两个主按钮；桌面主 CTA 在 1440×900 首屏之外
- **页面**：项目仓库（桌面 1440×900 / 手机 390×844）
- **文件:行号**：`src/Warehouse.jsx:718`（`添加容器` 用 `p-primary`）与顶栏 `开始录入`（`src/Portal.jsx:942`，`p-primary p-topbar-primary`）同屏；`src/Warehouse.jsx:930`（桌面 `.w-pack` 顺序安放卡）、`src/Warehouse.jsx:2373`（`生成安放预览` 按钮，当前源码在 PackSheet；运行版同一按钮位于桌面右栏）；当前构建中「生成安放预览」实测在 1440×900 首屏以下（截图 `d07` 底部只到「起始格位」）
- **现象**：手机截图中蓝色主按钮同时出现 2 个（`m30`：顶栏「开始录入」+ 页面「添加容器」）；桌面「顺序安放」的第 2/3 步与最终 CTA「生成安放预览」被页面头部（项目选择 + 摘要 + 容器卡片 ≈ 570px）挤到 900px 视口之外，用户必须先滚动才能完成本页唯一的业务动作。
- **违反**：`ui-baseline` §Design「Limit the accent color to one per view (primary blue); one primary button per screen」；§Layout「primary action reachable without scrolling past content」；`DESIGN.md` §4.3「归集已有样本盒/添加容器为主/次按钮」（应一主一次）。
- **修复**：`添加容器` 改 `className="p-secondary"`（保留顶栏 `开始录入` 为全页唯一 primary）；把「顺序安放」面板的提交区做成 sticky footer：
  ```jsx
  <div className="w-pack-foot">
    <button className="p-primary w-full" type="submit">生成安放预览</button>
  </div>
  ```
  ```css
  .w-pack-foot { position: sticky; bottom: 0; padding: 10px 0; background: var(--surface); border-top: 1px solid var(--border); }
  ```

---

## 3. P2（本轮应修）

### P2-1 嵌入模式 App 强制 100dvh，每个专注页多出 40px 无效滚动
- **页面**：所有专注录入页（手机空状态/有盒/样本盒/统计/设置；桌面专注模式）
- **文件:行号**：`src/style.css:127-129`（`.app-shell { min-height:100dvh }`，无 `.is-embedded` 覆盖）、`src/portal.css:1366-1375`（`.p-focus-bar` 40px）、`src/portal.css:1430-1434`（`.p-focus-body { min-height: calc(100dvh - 40px) }`）
- **现象**：实测手机专注页 `documentElement.scrollHeight = 884`（844+40），桌面空状态 `940`（900+40）；**连空状态页都能滚动 40px**，底部内容被多推 40px。
- **违反**：`ui-baseline` §Layout / `DESIGN.md` §6「无横向溢出、无遮挡」的精神（无意义滚动条 + 遮挡风险）。
- **修复**：`src/style.css` 增加
  ```css
  .app-shell.is-embedded { min-height: calc(100dvh - 40px); }
  ```

### P2-2 编辑类弹层没有 sticky footer，底部操作被长内容顶出
- **页面**：录入 App 样本盒详情弹层（`m14`）、新建样本盒弹层；390×844
- **文件:行号**：`src/style.css` `.modal { max-height: calc(100dvh - 32px); overflow: auto; }`（整块滚动）、`src/App.jsx:1656`（`.box-detail-actions` 在滚动内容末尾）、`src/style.css:2094`（`.modal-actions` 只有 `margin-top`）
- **现象**：BoxDetail 先渲染 81 格盒图（≈750px）+ 管号列表，再是「返回样本盒列表 / 导出 / 继续录入本盒」；实测截图 `m14` 中「导出」已贴视口底边、「返回样本盒列表」被裁掉。标题栏和关闭按钮也会随内容滚走。
- **违反**：`ui-accessibility` 项目备注「Mobile sheet/dialog: sticky footer buttons must remain reachable; long content scrolls inside the sheet body, not the page」；`ui-motion` 项目备注 bottom sheet 行为。
- **修复**：
  ```css
  .modal { display:flex; flex-direction:column; padding:0; overflow:hidden; }
  .modal-heading { padding:18px 18px 0; }
  .modal-body { overflow:auto; padding:0 18px; }
  .modal-actions { position:sticky; bottom:0; padding:12px 18px; background:var(--a-surface); border-top:1px solid var(--a-border); }
  ```
  并把 `NewBox` / `BoxDetail` / `ConfirmScan` 的内容包进 `<div className="modal-body">`。

### P2-3 库存「查看」详情不是抽屉/Sheet，而是插入表格上方的整宽内联卡
- **页面**：云平台 · 样本库存（桌面 `d06`、手机 `m25`）
- **文件:行号**：`src/Portal.jsx:1535-1536`（`scrollIntoView`）、`src/Portal.jsx:1597-1604`（`section.p-card.p-detail` 直接渲染在工具栏与表格之间）、`src/portal.css:1141`（`.p-detail`）
- **现象**：点「查看」后，详情以一张**整宽卡片插在表格上方**：手机实测 675px 高（占满 844 视口 80%），把表格整体推下去；桌面 1160×396。虽然 `scrollIntoView` 保证立即可见（这点是好的），但 `DESIGN.md` §4.2 明确要求「优先右侧抽屉，移动端全宽 sheet」；Escape 不会关闭（实测按键后卡片仍在）。卡片插拔会让列表位置抖动，且长表格里连续比对两条样本时上下文丢失。
- **违反**：`DESIGN.md` §4.2；`ui-baseline` §Components「优先使用项目既有 `Modal` 原语」、`ui-accessibility` 第 3 条（焦点/Escape 语义）。
- **修复**：把详情抽成 `DetailPanel`：桌面 `position:fixed; top:56px; right:0; bottom:0; width:420px; z-index:100; border-left:1px solid var(--border); background:var(--surface)` + 背景遮罩；≤760px 用 `position:fixed; inset:auto 0 0 0; max-height:85dvh; border-radius:10px 10px 0 0` 并加 `role="dialog" aria-modal="true"`、Escape 关闭、打开时焦点移到标题。

### P2-4 App 文本对比度不达标（主按钮白字 3.68:1）
- **页面**：录入 App 所有蓝色实心按钮（开启相机 / 建立并开始录入 / 保存编号规则 …）、设置页说明文字；云平台成功/危险状态标签、登录页脚注
- **文件:行号**：`src/style.css:21`（`--a-primary:#3b82f6`，按钮白字）、`src/style.css:1948`（`.toggle-row p { color: var(--a-text-3) }` = `#6b7684` 12px）、`src/portal.css:1067-1078`（`.p-tag-success/-warning/-danger/-info`）、`src/portal.css:262`（`.p-note { color: var(--text-3) }` = `#8f959e` 12px）
- **实测 WCAG 对比度**：`#fff on #3b82f6` = **3.68:1**（失败 4.5）；`#6b7684 on #12171d` = **3.90:1**（失败）；`.p-tag-success` 16a34a on ecfdf3 = **3.12:1**；`.p-tag-danger` dc2626 on fef3f2 = **4.44:1**；`.p-note` 8f959e on fff = **3.02:1**。参考：云平台主按钮 `#2563eb` 白字 = 5.17:1（通过）。
- **违反**：`ui-accessibility` 第 7 条「text/icon contrast ≥4.5:1」；`DESIGN.md` §2.3「状态色必须配文字」隐含文字本身要可读。
- **修复**：新增按钮专用色并替换实心按钮背景：
  ```css
  :root { --a-primary-btn: #2563eb; }  /* 白字 5.17:1 */
  .app-shell button.primary, .camera-start.primary { background: var(--a-primary-btn); border-color: var(--a-primary-btn); }
  .toggle-row p { color: var(--a-text-2); }        /* 7.1:1 */
  .p-tag-success { color: #15803d; } .p-tag-danger { color: #b91c1c; }
  .p-note { color: var(--text-2); }
  ```

### P2-5 移动端侧边导航抽屉：Escape 无效、焦点不进入、背景可滚
- **页面**：手机云平台任意页（`m21`/`m23`）
- **文件:行号**：`src/Portal.jsx:844-851`（`.p-nav-backdrop` 只有 onClick）、`src/Portal.jsx:506`（`navOpen` 状态没有任何 `keydown`/`effect`）；`src/portal.css:1503-1520`（`.p-sidebar z-index:60` / `.p-nav-backdrop z-index:55`）
- **现象（实测）**：打开抽屉后按 Escape，`class` 仍是 `p-nav-open`（不关闭）；`document.activeElement` 停在 `.p-menu`（焦点没有进入抽屉）；用滚轮/触摸滚动背景，`scrollY` 从 0 变到 169（正好等于 `scrollHeight 1013 - 844`），背景未被锁。点遮罩右半区可以关闭（这部分正常）。
- **违反**：`ui-accessibility` 第 2 条「Escape closes dialogs/sheets」、第 3 条「focus and dialogs… opening must not scroll the page behind it」；`ui-motion` 项目备注「Bottom sheets… keep the page behind scroll-locked, and restore scroll/focus on close」。
- **修复**：
  ```jsx
  useEffect(() => {
    if (!navOpen) return;
    const previous = document.activeElement;
    const onKey = (e) => e.key === "Escape" && setNavOpen(false);
    document.addEventListener("keydown", onKey);
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector("button")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
      previous?.focus();
    };
  }, [navOpen]);
  ```
  并给 `.p-menu` 加 `aria-expanded={navOpen} aria-controls="p-sidebar"`。

### P2-6 App 弹层：背景仍可滚 40px；autoFocus 子组件导致焦点无法还原
- **页面**：录入 App 任意弹层（新建样本盒为例），390×844 / 桌面窄窗
- **文件:行号**：`src/App.jsx:92-126`（Modal 的 `previous` 在 `useEffect` 里取；`document.body.style.overflow="hidden"`）、`src/App.jsx:1445`（名称输入 `autoFocus`）
- **现象**：打开弹层后 `window.scrollTo(0,300)` 实际滚到 `scrollY=40`（body 锁了、`documentElement` 没锁）；关闭后 `document.activeElement` 是 `BODY` 而不是触发按钮——因为子组件的 `autoFocus` 在 effect 之前就把焦点抢到了输入框，`previous` 记录的是即将卸载的 `<input>`，`previous?.focus()` 落空。
- **违反**：`ui-accessibility` 第 3 条「Opening a dialog must not scroll the page behind it」「restores focus on close」。
- **修复**：
  ```jsx
  const previous = useRef(null);
  if (previous.current === null) previous.current = document.activeElement; // 渲染期捕获
  useEffect(() => {
    el.current?.focus();
    document.documentElement.style.overflow = "hidden";
    ...
    return () => {
      document.documentElement.style.overflow = "";
      requestAnimationFrame(() => previous.current?.focus?.());
    };
  }, []);
  ```

### P2-7 3D 仓库的 requestAnimationFrame 循环常驻，离屏/静止仍在渲染
- **页面**：项目仓库 3D（桌面 `d08`、手机 `m31`）
- **文件:行号**：`src/Container3D.jsx:631-644`（`animate()` 无停止条件，每帧 `controls.update() + renderer.render()`；仅卸载时 `cancelAnimationFrame`）
- **现象**：无论 3D 画布是否在视口内、是否开启「自动旋转」，循环都在跑。手机仓库页文档高 3958px，用户滚到下方列表/弹层时 3D 仍在后台渲染，冷库低端安卓机上会掉帧、耗电。
- **违反**：`ui-motion` §Never「No requestAnimationFrame loop without a stop condition; pause when off-screen」；`ui-baseline` §Performance「Keep 3D canvases out of re-render loops」。
- **修复**：用 IntersectionObserver + visibilitychange 控制循环：
  ```js
  let raf = 0, visible = false;
  const start = () => { if (!raf) animate(); };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; visible ? start() : stop(); });
  io.observe(el);
  document.addEventListener("visibilitychange", () => { document.hidden ? stop() : visible && start(); });
  ```
  更彻底：`autoRotate=false` 且无交互时不进循环，改成 `controls.addEventListener("change", renderOnce)` 按需渲染。

### P2-8 3D 手机提示仍写「滚轮缩放」，与 DESIGN 的双指缩放不符
- **页面**：项目仓库 3D（390×844，按格位精度），`m31`
- **文件:行号**：`src/Container3D.jsx:803`（`mode==="slot"` 时固定输出「拖动旋转 · 滚轮缩放 · 点击格位选择起点」）、`src/Container3D.jsx:92-105`（canvas `aria-label` 同样写「滚轮缩放」）
- **现象**：手机上（无滚轮）提示教用户用滚轮；`DESIGN.md` §4.3 要求「手机端 3D 支持轻点选层/格位、拖动旋转、双指缩放」。代码里其实已实现双指缩放（`src/Container3D.jsx:550`），只是文案没按设备切换。
- **违反**：`DESIGN.md` §4.3、§3「错误文案 = 发生了什么 + 怎么处理」（提示文案必须可执行）。
- **修复**：
  ```js
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const hint = coarse ? "拖动旋转 · 双指缩放 · 轻点格位选择起点"
                      : "拖动旋转 · 滚轮缩放 · 点击格位选择起点";
  ```
  `aria-label` 同样按 `coarse` 输出，并加 `aria-describedby` 指向下方 `.w-grid`（逐层格位图）标题，说明键盘/读屏可用下方列表选择起点。

### P2-9 手机 App 关键控件小于 40px
- **页面**：录入 App 有盒页 / 专注栏
- **文件:行号**：`src/style.css:648-655`（`.mode-switch button { min-height:30px }`，容器 36px）、`src/portal.css:1387-1394`（`.p-focus-back { min-height:28px; padding:0 }`）、`src/App.jsx:690`（盒图 `fit={{height:320, cell:32}}`，实测格位 30×30）、`src/App.jsx:790-806`（空标签/撤销）
- **实测**：模式切换按钮 119×**30**、返回团队管理 94×**28**、换盒 269×**28**、盒图格 30×30、撤销按钮 135×44 但 disabled 时只有 opacity（无说明）。
- **违反**：`ui-accessibility` 触控目标备注（主 44 / 次 40）、第 7 条「disabled state uses opacity plus text, not color alone」。
- **修复**：`.mode-switch button{min-height:40px}`、`.mode-switch{height:44px}`；`.p-focus-back{min-height:40px; padding:0 8px; margin-left:-8px}`；`.box-bar-name{min-height:40px}`；盒图在手机上按 P1-1 默认收起，展开态格位改 `cell: 36`（`fit` 由 `useIsMobile` 决定）；撤销禁用时补 `aria-disabled` + `title="还没有可撤销的录入"` 或文案「撤销上一管（无记录）」。

### P2-10 错误提示没有按 alert 播报；相机失败后仍推同一个失败动作
- **页面**：录入 App（Toast、摄像头失败态 `m36`）
- **文件:行号**：`src/App.jsx:1085`（`<div className={`toast ${toast.type}`} role="status">`，error 也是 status）、`src/Scanner.jsx:439-446`（错误文案 `{error || …}` 直接替换提示文字，无 `role="alert"`/`aria-live`）
- **现象**：摄像头不可用时，屏幕上就地出现「未找到摄像头，可上传照片或手动输入。」（位置正确，这点值得保留），但该 DOM 没有 live region，读屏用户听不到；同时主按钮仍是「开启相机」（刚失败的动作），「上传图片」还是次要按钮，用户容易反复点。App 的错误 Toast 也是 `role="status"`（礼貌级），不是 `alert`。
- **违反**：`ui-accessibility` 第 6 条「critical errors use aria-live/role="alert"」；`ui-baseline` §Design「one primary button per screen」+ 错误恢复路径。
- **修复**：
  ```jsx
  <p role={error ? "alert" : undefined}>{error || "条码自动识别，也可切换到「文字」"}</p>
  <div className={`toast ${toast.type}`} role={toast.type === "error" ? "alert" : "status"}>
  ```
  相机失败后把「开启相机」降为 `secondary`、「上传图片」升为 `primary`，并把 `.camera-tag` 改为「相机不可用」。

---

## 4. P3（随迭代修）

### P3-1 专注模式顶栏缺 safe-area-top（需真机确认）
- **页面**：手机专注模式顶栏（`m06` 等所有 App 页顶部）
- **文件:行号**：`src/portal.css:1366-1372`（`.p-focus-bar { height:40px; padding:0 16px }`，无 `env(safe-area-inset-top)`）对比 `src/style.css:405-407`（`.topbar` 已处理 `env(safe-area-inset-top)`）
- **现象**：专注模式里 App 自己的深色 `.topbar` 不渲染，顶部只剩这条 40px 白色栏；若以安装式/PWA 打开云平台，栏与「返回团队管理」会压在刘海/状态栏下。普通 Safari 地址栏模式下 safe-area 为 0，故未在 Chromium 复现。
- **违反**：`ui-baseline` §Components「Use `100dvh` … respect `env(safe-area-inset-*)` for fixed bars」。
- **修复**：`.p-focus-bar { height: calc(40px + env(safe-area-inset-top)); padding-top: env(safe-area-inset-top); }`。

### P3-2 「查看 / 定位并移出」等文字链接触控区极窄
- **页面**：手机云平台表格与仓库列表
- **文件:行号**：`src/portal.css:143-157`（`.portal .p-link { min-height:0; padding:0; font-size:12px }`）
- **实测**：仓库「定位并移出」78×28；库存「查看」同为 `p-link`。
- **违反**：`ui-accessibility` 触控目标（次操作 ≥40）。
- **修复**：手机端 `.portal .p-link { min-height:32px; padding:0 6px; }`，或整行可点（把行做成 button）。

### P3-3 空状态「暂无运营记录」没有下一步操作
- **页面**：运营后台 · 运营记录
- **文件:行号**：`src/Platform.jsx:1034-1037`
- **现象**：`<strong>暂无运营记录</strong><p>完成一次…会留下记录。</p>`，无按钮；同页的「暂无团队」空状态是有「刷新」按钮的，两者不一致。
- **违反**：`DESIGN.md` §3「空状态必须给出下一步：标题 + 一句说明 + 一个主操作」；`ui-baseline` §Design「Empty states MUST have one clear next action」。
- **修复**：复用 `loadData` 加 `<button className="pf-secondary" onClick={loadData} disabled={dataLoading}>刷新</button>`。

### P3-4 z-index 未遵守统一刻度
- **页面**：全局（云平台 / 仓库 / App）
- **文件:行号**：`src/portal.css:1506`（抽屉 60）、`src/portal.css:1512`（遮罩 55）、`src/style.css:2383`（toast 110）、`src/style.css:2050`（modal-backdrop 100）、`src/style.css:405`（topbar 15）
- **现象**：实际刻度 1/2/3/15/20/30/55/60/100/110/200；规则要求 page 1 / sticky 20 / drawer 100 / dialog 200 / toast 300。
- **违反**：`ui-baseline` §Layout「Keep one fixed z-index scale」。
- **修复**：定义 `--z-sticky:20; --z-drawer:100; --z-dialog:200; --z-toast:300`，替换上述值（toast 110→300、抽屉 60→100、遮罩 55→90）。

### P3-5 操作记录两个 Tab 缺完整 tabs 语义
- **页面**：云平台 · 操作记录（`m28`/`d10`）
- **文件:行号**：`src/Portal.jsx:1299-1320`（`role="tablist"` + 两个 `role="tab"`，但没有 `aria-controls`/`tabpanel`/方向键）
- **违反**：`ui-accessibility` 第 4 条「native semantics… don't skip」；不完整的 ARIA tab 模式对读屏用户比普通按钮更差。
- **修复**：要么补全（`id`/`aria-controls`/`role="tabpanel"`/左右方向键），要么去掉 `role="tab"` 改用 `aria-pressed` 按钮 + 下方内容区。

### P3-6 3D 画布不可聚焦、无键盘视角控制
- **页面**：项目仓库 3D
- **文件:行号**：`src/Container3D.jsx:92-105`（canvas 只设 `role="img"` + `aria-label`，未设 `tabIndex`，实测 `tabIndex=-1`）
- **现象**：键盘用户不能旋转/缩放/选格位；下方「逐层格位图」提供了等价选择列表（`.w-grid` 按钮 40×34），但画布本身无提示指向它。
- **违反**：`ui-accessibility` 项目备注「3D canvas: keep role="img" and an aria-label that describes the interaction; expose equivalent tap-target lists for keyboard and screen-reader users」——等价列表已在，但缺「可达」这一半。
- **修复**：canvas 加 `tabIndex={0}`，`keydown` 里 ArrowLeft/Right 调 `commands.current.rotate(±0.2)`、`+/-` 调 `zoom()`；`aria-describedby` 指向逐层格位图标题；`.w-grid button{min-width:40px;min-height:40px}`。

### P3-7 手机样本盒列表卡片偏松，13 盒需 2.6 屏
- **页面**：录入 App · 样本盒（`m13`）
- **文件:行号**：`src/BoxLibrary.jsx:96-160`（卡片 4 行：名称+状态 / 规格+操作人 / 库位 / 进度条）；手机实测文档高 **2200px**（13 盒）
- **现象**：`DESIGN.md` §5.3 只要求「盒名、进度 n/m、状态标签」，当前多了整行库位（长文本）与独立进度行；卡片约 160px/个。
- **违反**：`ui-baseline` §Typography「Dense cells SHOULD truncate」；`DESIGN.md` §5.3（列表信息以三要素为主）。
- **修复**：`.box-row-location{ white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }`，并把「9×9 格 · 操作人」与库位合并为一行（用 ` · ` 分隔），预计每卡降到 ~128px。

### P3-8 平台指标「活跃团队 0」与「试用中 4」并列，缺定义
- **页面**：运营后台指标行（`d15`）
- **文件:行号**：`src/Platform.jsx:817-818` 指标数组（`["团队数", overview?.teams]`、`["活跃团队", overview?.active]`、`["试用中", …]`）
- **现象**：4 个团队全部试用中、活跃团队显示 0，两卡并排没有说明「活跃」= 已开通付费，运营容易误读为数据错误。
- **违反**：`DESIGN.md` §0「界面先回答我在哪 / 该做什么」——指标必须自解释；§3「删除重复解释」不等于缺定义。
- **修复**：指标卡下加一行 12px `--text-2` 说明「已开通付费的团队数」，或用 `title`。

### P3-9 移动端顶栏页名与页面 H1 重复
- **页面**：手机云平台（概览 `m20`、库存 `m24`、成员 `m27`、操作记录 `m28`、订阅 `m29`、仓库 `m30`）
- **文件:行号**：`src/Portal.jsx:913`（顶栏 `.p-crumb` 显示当前页名）+ `src/Portal.jsx:975`（`<h1>{currentLabel}</h1>`）；`src/portal.css:1617-1640`（≤760px 隐藏 `.p-crumb-prefix`）
- **现象**：同一页名在 52px 顶栏和 H1 各出现一次（桌面是「团队空间 / 概览」面包屑 + H1，符合 DESIGN §4.1；手机隐藏前缀后变成重复）。
- **违反**：`DESIGN.md` §3「删除重复解释；同一条信息只出现一次」。
- **修复**：手机端顶栏只显示面包屑（`团队空间 /` 保留），或顶栏隐藏 `.p-crumb` 只留 H1。

---

## 5. Top 8 高杠杆修复（按投入产出排序）

| # | 修复 | 改动量 | 收益 |
| --- | --- | --- | --- |
| 1 | 手机录入页把 `.scan-action-row` 提到盒图之前 + 手机默认收起盒图（P1-1） | 3 行 CSS + 1 行 useState | 撤销/空标签/手动输入从「滚 1.5 屏」变成首屏可达，直接服务冷库主流程 |
| 2 | 一条手机媒体查询统一云平台触控目标到 40px（P1-2） | ~10 行 CSS | 菜单/开始录入/3D 工具条/文字链接触控全部达标，覆盖所有手机页 |
| 3 | 仓库「添加容器」降级为 `p-secondary` + 安放 CTA sticky（P1-3） | 1 个 className + ~6 行 CSS | 恢复单一主操作；桌面 1440×900 不用滚动即可生成安放预览 |
| 4 | `.app-shell.is-embedded{min-height:calc(100dvh-40px)}`（P2-1） | 1 行 CSS | 所有专注页去掉 40px 无效滚动/空状态滚动条 |
| 5 | 弹层 sticky footer + 锁 `documentElement` + 渲染期捕获焦点（P2-2/P2-6） | ~15 行 CSS + 5 行 JSX | 盒详情/新建盒的底部操作始终可点；弹层关闭后焦点回到触发按钮 |
| 6 | 抽屉 Escape / 焦点 / 滚动锁（P2-5） | ~15 行 useEffect | 手机导航抽屉变成真正可键盘/读屏关闭的 sheet |
| 7 | 三个对比度 token 调整（P2-4） | 5 行 CSS | App 主按钮、设置说明、云状态标签达到 AA |
| 8 | 3D 循环离屏暂停 + 手机提示改双指（P2-7/P2-8） | ~15 行 JS | 手机仓库掉帧/耗电下降；提示与真实手势一致 |

---

## 6. 「不建议改」清单（避免过度设计 / 推翻现有体系）

1. **不要统一深浅两套底色**：App 深色（冷库/相机取景）与云平台浅色（办公室密集表格）是 DESIGN §1 的明确分工，不是不一致。
2. **不要压缩录入页取景区**：相机是主视觉，253px 高度（`clamp(220px,30dvh,300px)`）合理；要解决首屏问题是调整盒图/操作行顺序，不是把相机压小。
3. **不要把 81 格盒图改成栅格卡片或分页**：格位数据本质是矩阵；保留 BoxGrid 单一实例（手机端用 `display:contents` 重排已是好方案）。
4. **不要给 3D 画布换浅色底或加渐变**：DESIGN §4.3 明确允许深色画布，`#0f1722` 是正确选择；只需要修文案、性能和键盘可达。
5. **不要把箱子/团队/订阅的表格改成卡片流**：桌面 1440 下表格密度正确；只在 ≤760px 隐藏低优先列（现状已如此，实测无横向溢出）。
6. **保留手机底部 5 项导航**：380–390px 下 5×78px 不换行不溢出（实测），符合 DESIGN §5.2；不要退回 4 项或改成浮动胶囊。
7. **保留空状态在录入页的垂直居中**：本次 40px 无效滚动来自 `.app-shell` 高度而非居中逻辑（注释已说明 auto margin 退化），不要为此删掉居中。
8. **保留旧 App 的 `Modal` 原语**：它已有 role/aria-modal/aria-label/焦点陷阱/Escape（实测焦点未逃逸），只需补 sticky footer 与焦点还原，不要换库。
9. **保留「导出 CSV / 导出 JSON」双导出与订阅页人工开通说明**：这是产品运营现状（DESIGN §4.4），不是占位文案。
10. **演示项目描述「三位成员采集的样本，统一归集、按序安放。」是数据内容**：不在 UI 层删；若觉得语气偏宣传，应改 `.data` 种子数据而非组件。
11. **不要给按钮/卡片加阴影、发光、玻璃拟态**：当前两套主题都是 1px 边框 + 平涂（DESIGN §2），已达标；审查中未发现渐变/backdrop-filter（dist CSS 扫描为 0 处）。
12. **不要全面重写动效**：实测运行版 CSS 过渡只有 150–160ms 的颜色/透明度/边框，sheet 入场 160–180ms transform+opacity，已符合 ui-motion 的 ≤200ms 与「只动 transform/opacity」；仅 3D 循环需优化。

---

## 7. 未覆盖 / 未验证范围（诚实说明）

1. **真机 iOS/Android**：未上真机。safe-area、刘海、iOS Safari 的 `100dvh` 行为、软键盘顶起、动态字体放大、VoiceOver/TalkBack 实际播报均未验证；Chromium 的 `hasTouch` 模拟不能代替真机。
2. **相机 / 扫码 / 文字 OCR / 语音识别真实链路**：headless 无摄像头/麦克风，只验证了「相机不可用」错误态（`m36`）和语音页空态（`m12`）；连续扫码、去重、语音识别准确率未验证。
3. **并行改造中的仓库弹层版**：审查对象是 12:14 的运行构建；`src/Warehouse.jsx`（12:27 仍在改）新增的 `w-mobilebar`（48px 按钮）、顺序安放 Sheet、容器 Designer Sheet、`docs/WAREHOUSE-MOBILE-SHEETS.md` 描述的交互**未在运行版出现，因此未审查**。运行版缺失移动端仓库操作条、运行版 3958px 超长仓库页等「旧构建」现象不作为问题计入（当前源码已有对应 mock 组件与 Sheet，但尚未构建上线，无法截图验证）。
4. **桌面独立 PWA 形态**：`App` 目前只在 Portal 专注模式（embedded）下可达；`main.jsx` 的 legacy 全屏入口在本 QA 环境不可达，未审。
5. **平板/中间宽度**：只按要求跑了 390×844 与 1440×900；768–1280 宽度的表格横向滚动提示、书架布局未验证。
6. **跨浏览器**：只跑 Chromium（chromium-1217）；Safari/Firefox 的 `dvh`、`env()`、`prefers-reduced-motion` 实际行为未验证。
7. **对比度/axe 全量扫描**：对比度是按 DESIGN token 手算 WCAG 比值（数值见 P2-4），没有跑 axe-core/Lighthouse；个别半透明/图片上的文字未覆盖。
8. **动效运行时性能**：只做了静态 CSS 扫描 + 3D 代码审查，没有跑 Performance 面板量化帧率/长任务。
9. **表格分页/导出内容/订阅支付/登录找回密码流程**：未逐项验证（页面存在，未做端到端断言）。
10. **失败重试与离线同步 UI**：只看到 `view.error`/toast 的错误通道，未构造断网/冲突场景验证「错误就近展示」在长页面中的真实表现。

---

## 8. 截图与数据索引

截图目录：`artifacts/ui-audit-2026-11/`（gitignore 内，不污染仓库）。

**桌面 1440×900**：`d01-login` / `d02-register` / `d04-overview` / `d05-inventory` / `d06-inventory-detail` / `d07-warehouse` / `d08-warehouse-3d` / `d08b-warehouse-bottom` / `d09-members` / `d10-audit` / `d11-subscription` / `d12-record-empty` / `d13-record-box` / `d14-platform-login` / `d15-platform-overview` / `d16-platform-bottom` / `d17-platform-subscription-modal` / `d18-platform-delete-modal`

**手机 390×844**：`m01-login` / `m03-record-empty` / `m04-newbox-modal` / `m05-newbox-filled` / `m06-record-newbox` / `m07-record-boxmap-top` / `m08-record-boxmap-center` / `m09-record-actions` / `m10-record-boxmap-collapsed` / `m11-manual` / `m12-voice` / `m13-boxes` / `m14-box-detail` / `m15-stats` / `m16-settings` / `m17-warehouse` / `m18-warehouse-3d` / `m19-warehouse-bottom` / `m20-overview` / `m21-nav-drawer` / `m22-overview-full` / `m23-overview-top` / `m24-inventory` / `m25-inventory-detail` / `m26-inventory-empty` / `m27-members` / `m28-audit` / `m29-subscription` / `m30-warehouse-top` / `m31-warehouse-3d-canvas` / `m34-warehouse-designer` / `m35-warehouse-bottom` / `m36-camera-error`

**关键实测数据**（390×844，scrollY=0）：

| 页面 | 文档高 | 说明 |
| --- | --- | --- |
| 录入·空状态 | 884 | 844+40：P2-1 的 40px 无效滚动 |
| 录入·有盒（盒图展开） | 1360 | 操作行 top 1173（P1-1） |
| 录入·有盒（盒图收起） | 933 | 操作行才接近首屏 |
| 录入·手动输入展开 | 1501 | 手动输入在末尾追加 |
| 样本盒列表（13 盒） | 2200 | 2.6 屏（P3-7） |
| 统计 | 953 | 正常 |
| 设置 | 1656 | 正常（分组多） |
| 云平台仓库 | 3958 | 运行版旧构建，含 3D + 逐层格位图 + 容器内样本盒全量列表 |
| 云平台概览 | 1013 | 正常 |

**ARIA / 交互实测摘要**：App `Modal` 的 tab 焦点 25 次未逃逸、`role=dialog`/`aria-modal`/`aria-label` 齐全；`role=switch` 44×26 有 `aria-label`/`aria-checked`；表格 `th` 存在；导航按钮 `aria-current` 正确；焦点环 `outline: 2px solid #2563eb` 存在；侧边抽屉 Escape 不关闭、背景滚动未锁（P2-5）；App 弹层关闭后焦点落 `BODY`（P2-6）；3D canvas `role=img` + `aria-label` 但 `tabIndex=-1`（P3-6）。

---

## 9. 与任务要求的对照

| 要求 | 结果 |
| --- | --- |
| 手机首屏密度与滚动负担 | P1-1、P2-1、P3-7，含实测文档高/元素坐标 |
| 主操作唯一性/可达性 | P1-1、P1-3 |
| 触控目标 | P1-2、P2-9、P3-2（逐元素实测尺寸） |
| 弹层/抽屉 | P2-2、P2-3、P2-5、P2-6 |
| 错误就近展示 | P2-10 + 正面确认：库存/新建盒错误在字段旁、相机错误在取景区内（位置正确） |
| safe-area | P3-1（静态检查；真机未验证） |
| 空状态 | P3-3 + 正面确认：录入空状态/盒库空状态/库存空结果都有下一步动作 |
| 表格与长文本 | 桌面表格 44px 行高/th/tabular-nums 达标；手机隐藏低优先列、无横向溢出（实测）；P3-7 列表截断建议 |
| 动效属性与时长 | 正面确认：dist CSS 无 >200ms 过渡、无渐变/backdrop-filter；P2-7 为 3D rAF 循环（唯一 ui-motion 硬违规） |
| 3D 交互可访问性 | P2-8、P3-6，另有 P2-7 性能 |
