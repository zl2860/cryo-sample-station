# 手机端仓库弹窗化 + 行/列精度 + 容器参数快捷沿用

本轮解决三个现场问题：手机端仓库页太长（点选后纵向长出面板）、按层/区精度不够用、容器逐层填写太慢。
所有规则同时受 `DESIGN.md`、`docs/WAREHOUSE-GRANULARITY.md` 与 `ui-baseline` / `ui-accessibility` / `ui-motion` 约束。

## 1. 手机端仓库交互：页面短、操作进弹层

目标：390×844 首屏能看到「当前项目 + 容器卡片 + 主要操作」，**不需要大量上下滚动才能完成一次安放**。编辑类操作一律用弹层，弹层内部滚动、底部按钮固定。

- 页面只保留：项目栏（当前项目 + 新建/设置入口）、项目摘要（一行）、容器卡片（横向 2 列或单列短卡）、当前容器 3D 视图（≤340px）、底部吸附操作条（「归集样本盒」「添加容器」「顺序安放」）。
- 以下操作在手机上改为 **底部弹层 / 全屏 sheet**（桌面 ≥1000px 仍可用弹层或保留现有内联面板，不强制）：
  | 操作 | 弹层形式 | 内容 |
  | --- | --- | --- |
  | 新建 / 设置项目 | 全屏 sheet（90dvh） | 名称、说明、库位精度、项目管理员；底部固定「取消 / 保存」 |
  | 容器设计器 | 全屏 sheet（92dvh） | 容器名、层数、每层行/列/高 + 层名；内部滚动；底部固定「取消 / 创建」 |
  | 归集已有样本盒 | 底部 sheet（70dvh） | 来源选择 + 复选列表；底部固定「取消 / 归入 N 盒」 |
  | 顺序安放 | 分步 sheet（90dvh） | ① 选择样本盒 ② 选择起始位置 ③ 预览确认；底部固定「上一步 / 下一步 / 确认安放」 |
- 弹层规则：遮罩点击可关闭（有未保存修改时二次确认）、Escape 关闭、打开时锁定页面滚动、关闭后焦点回到触发按钮、`env(safe-area-inset-bottom)` 适配、进入 160–200ms transform/opacity。
- 失败提示出现在弹层内操作按钮上方（`role="alert"`），同时保留全局 toast。
- 3D 仍在页面内；弹层第②步不重复渲染 3D，只提供可点击的位置选择（层列表 / 行列条），与页面 3D 双向同步。

## 1.1 2.5D 层叠选位器（飞机选座 + 拨盘）

- 顺序安放第 2 步（手机向导/桌面内联）使用 2.5D 层叠视图选择起点：当前层倾斜托盘抬升清晰，相邻层半透明作空间参照，点击托盘切换层；固定 前(门)/后/左/右 方向标签与 HUD（第 N 层/共 M 层 · 第 S 叠/共 K 叠 · 行 x 列 y）；换层 200ms 收拢/展开、换叠 160ms 薄片高亮抬升（仅 transform/opacity，reduced-motion 关闭）。平铺座位图仍保留：当前层 rows×cols 座位图，行号在左、列号在上；已占用绿色、预览琥珀、选中蓝、可用白，四色图例。
- 右侧「层」「叠」半圆拨盘（iOS Picker wheel 风格，3 项窗口、中间放大高亮、± 按钮 + 触摸拖动 + 键盘方向键）；拨层切层、拨叠切换叠高；shelf 只显示层拨盘，row/col 隐藏叠拨盘并显示每行/列容量。
- 与 3D 选中双向同步；16 列容器座位图可横向滚动并提示「左右滑动查看全部列」。
- 3D 画布同时提供放大标签、前/后/左/右/上方向箭头与 HUD（已用/总量、样本数、层数）。

## 2. 新增「按行」「按列」库位精度

`locationMode` 扩展为 5 种，精度从细到粗：`slot > row = col > shelf > container`。

| 模式 | placement | 容量口径 | 标签 |
| --- | --- | --- | --- |
| `slot` | `{containerId,shelfId,row,col,stack}` | 每格 1 盒 | `容器 / 层 / 行x · 列y · 叠z` |
| `row` | `{containerId,shelfId,row}` | 每行 `cols × stacks` 盒 | `容器 / 层 / 第 N 行` |
| `col` | `{containerId,shelfId,col}` | 每列 `rows × stacks` 盒 | `容器 / 层 / 第 N 列` |
| `shelf` | `{containerId,shelfId}` | 每层 `rows × cols × stacks` | `容器 / 层` |
| `container` | `{containerId}` | 容器总容量 | `容器` |

- `box.location`：row 模式 `{freezer,rack,shelf:"第 N 行"}`；col 模式 `{freezer,rack,shelf:"第 N 列"}`；其余沿用现规则。
- `packingPlan(container, boxes, ids, order, startKey, mode)`：
  - row：`startKey` 为 `shelfId` 或 `shelfId:row`；按行顺序填满每行容量后进入下一行/下一层。
  - col：`startKey` 为 `shelfId` 或 `shelfId:col`；同理。
- 精度升级限制：`container → shelf → row/col → slot` 视为提高精度，项目下已有安放盒子时拒绝；降级允许并保留旧字段（展示按新精度）。
- `UPDATE_CONTAINER` 按模式校验已有盒子：row 模式行号 < rows 且每行盒数 ≤ cols×stacks；col 同理。

## 3. 容器设计器：逐层快捷沿用

- 第 2 层起每层标题右侧提供「复制上一层」按钮（图标 + 文字，≥40px 触控），一键复制上一层的 `rows/cols/stacks`（层名不复制，保持「第 N 层」或用户已填名称）。
- 提供「全部沿用上一层」快捷：把当前层参数应用到其后所有层（一次点击，可撤销：再点「恢复」不做，直接改回即可；不做复杂 undo）。
- 层数输入旁提供「+ 添层」「删除末层」快捷，避免只靠数字框。
- 每层显示该层容量（行×列×高），并在底部汇总总盒位。

## 4. UI Skills 基线（本轮必做）

参考 https://www.ui-skills.com/ 的 `baseline-ui` / `fixing-accessibility` / `fixing-motion-performance`，已以项目 skill 形式落地：`ui-baseline`、`ui-accessibility`、`ui-motion`。本轮改动必须满足：

- 每屏一个主操作；弹层每步一个主按钮。
- 错误就近展示；破坏性操作（停用容器、删除层）用站内弹窗确认。
- 图标按钮 `aria-label`；弹层焦点管理复用现有 `Modal` 模式；Escape 关闭。
- 动效只用 transform/opacity，≤200ms，尊重 reduced-motion。
- 触控目标：主按钮 ≥48px，次要 ≥40px；底部固定条适配 safe-area。
- 禁止渐变/发光/大圆角；强调色单一。
- 数字等宽；长文本截断；空状态给下一步。

## 5. 验收

- `npm test` 全绿（新增 row/col 精度用例）；slot e2e 13/13。
- 手机 390×844：不打开任何弹层时页面高度 ≤ 2 屏；完成「建项目→建容器→选盒→安放」全程主要通过弹层，页面无需来回长滚动；三种精度（shelf/row/col）各走一遍。
- 弹层：焦点陷阱、Escape、遮罩关闭、滚动锁定、底部按钮可见、无横向溢出、无 pageerror。
- 容器设计器：复制上一层后参数一致；总盒位实时更新。
