# iOS / SwiftUI 风格适配（手机端）与导航教程

来源：用户要求参考 `dimillian/skills` 的 `swiftui-ui-patterns`（已安装到 `.dsh/skills/swiftui-ui-patterns/`）与最新 iOS 视觉语言，对**手机端**做统一升级；同时补一个用户可见的「导航教程」。
本文件是 DESIGN.md 的补充：桌面控制台不变，手机 App 与手机云平台向 iOS/SwiftUI 靠拢。

## 0. 教程（用户明确要求）

手机 App 首次进入录入页时自动展示「导航教程」，之后可从「设置 → 使用教程」或空状态「查看使用教程」重看。

- 5 步，每步一张示意图（可用现有截图/图标构图）+ 标题 + 一句说明 + 「下一步 / 跳过」：
  1. **顶部**：当前盒、进度、同步状态；点盒名可换盒。
  2. **取景区**：条码自动入格；「文字」切手写识别；「语音」逐位读；「上传标签图片」把图片直接作为标签（不做 OCR）。
  3. **盒图**：就在上传图片下方，当前格高亮，已录格点亮；点格可看/改该管。
  4. **底部导航**：录入 / 样本盒 / 统计 / 设置 / 仓库；录完几十盒可直接去「仓库」安放，不用回电脑。
  5. **操作条**：空标签、撤销上一管、手动输入常驻在底部导航上方，任何滚动位置都可点。
- 交互：圆点指示、可左右滑、Escape/遮罩不关闭（避免误触），必须点「跳过」或完成；完成后写入 `localStorage["cryokeep-tour-v1:<userId>:<deviceId>"]`；设置页显示「重新查看导航教程」；
- 可访问性：`role="dialog"`、`aria-modal`、焦点进入、Tab 循环、关闭后焦点回触发元素。
- 空状态增加次要按钮「查看使用教程」。

## 1. 设计令牌（手机端）

### 1.1 深色（录入 App）

```
--ios-bg:#000000;        --ios-card:#1c1c1e;   --ios-card-2:#2c2c2e;
--ios-sep:#38383a;       --ios-label:#ffffff;
--ios-label-2:rgba(235,235,245,.6);  --ios-label-3:rgba(235,235,245,.3);
--ios-blue:#0a84ff;      --ios-green:#30d158; --ios-orange:#ff9f0a; --ios-red:#ff453a;
--ios-fill:rgba(120,120,128,.36);    --ios-fill-2:rgba(120,120,128,.24);
--ios-material:rgba(22,22,24,.82);
```

### 1.2 浅色（手机云平台/仓库，iOS 浅色）

```
--ios-bg:#f2f2f7; --ios-card:#ffffff; --ios-sep:#c6c6c8;
--ios-label:#000000; --ios-label-2:rgba(60,60,67,.6); --ios-blue:#007aff;
--ios-material:rgba(249,249,249,.82);
```

### 1.3 字体与字号

- 字体栈：`-apple-system, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif`；数字 `font-variant-numeric: tabular-nums`。
- iOS 字号映射（px）：largeTitle 34/41 粗；title2 22/28 半粗；headline 17/22 半粗；body 17/22；subhead 15/20；footnote 13/18；caption 11/13。
- 数据密集表格可降到 15/13，但正文不小于 13；不要全大写英文小标题。

## 2. 组件规范

### 2.1 Tab Bar（底部导航）

- 高 49px + `env(safe-area-inset-bottom)`；图标 24、文字 10/13；选中 `--ios-blue`，未选中 `--ios-label-2`。
- 背景：静态半透明材质 `--ios-material` + `backdrop-filter: blur(20px) saturate(180%)`，顶部 0.5px 分隔线；**不做动画模糊**。
- 5 项：录入 / 样本盒 / 统计 / 设置 / 仓库（仓库仅团队云模式）。切换时轻触觉（`navigator.vibrate?.(8)`，可在设置关闭）。

### 2.2 Navigation Bar（顶部）

- 高度 44（嵌入专注模式时为 44 内，外加 Portal 的 40px 返回条可保留）；标题 17 半粗居中，滚动后加材质背景与分隔线；返回用 ‹ 图标 + 文字。
- 需要大标题的页面（样本盒/统计/设置）使用 34 粗标题，滚动时收缩为 17 居中（transform/opacity，≤200ms）。

### 2.3 分组列表（设置/详情/列表）

- 背景 `--ios-bg`；分组卡 `--ios-card`，圆角 10，左右 16 边距；行高 ≥44，分隔线 `--ios-sep` 且左缩进 16（最后一行无分隔）。
- 右侧 chevron（lucide ChevronRight 16，label-3）；分组头 13 label-2，左右 16。
- 设置项右侧为开关（Switch）或值文本；不要每项都套边框卡片。

### 2.4 控件

- 主按钮：胶囊（radius 999）、高 50、`--ios-blue` 填充、白字 17 半粗；同屏仅一个。
- 次按钮：`--ios-fill-2` 填充、文字 `--ios-blue`（iOS gray button）或描边；高 44。
- 文本按钮：蓝色 17，仅用于「跳过/重试」等轻操作。
- Switch：51×31，开 `--ios-green`，关闭 `--ios-fill`，带 200ms transform 滑块。
- 分段选择：高 32，背景 `--ios-fill-2`，选中 pill `--ios-card-2`（深）/白（浅），圆角 9。
- 输入框：高 44、`--ios-card-2` 背景、圆角 10、无边框；聚焦时 2px `--ios-blue` 边框。
- 提示/错误：就近显示，13 号；危险操作用 UIAlert 风格居中弹窗（270px、圆角 14、按钮分隔线）。

### 2.5 Sheet / Dialog

- 底部 sheet：圆角 10 顶部、`--ios-card` 背景、顶部 grabber（36×5 圆角胶囊 `--ios-label-3`）、遮罩 `rgba(0,0,0,.4)`；高度 60%（medium）/ 92%（large），内部滚动、底部 sticky 操作区 + safe-area。
- 进入动画：`transform: translateY(8px)` + opacity，320ms `cubic-bezier(.32,.72,0,1)`（低频、仅 transform/opacity）；`prefers-reduced-motion` 时取消。
- 弹窗（Alert）：居中、270px、圆角 14、标题 17 半粗、正文 13、按钮 44 且以分隔线切分，取消在左、主操作在右。

### 2.6 状态与反馈

- 成功/失败用 haptic（若支持）+ 文字；不要只靠颜色。
- Toast 采用 iOS 通知样式：顶部或底部胶囊卡片，材质背景、13 号，自动消失。
- 空状态：图标 40、标题 17 半粗、说明 13 label-2、一个主按钮。

## 3. 页面级调整

- **录入 App**：全部换成 iOS 深色分组风格；扫描页顶部用内联导航栏（盒名 + 进度 + 同步），取景区圆角 10；操作条做成 iOS 工具条（材质背景、按钮 44 高、文字 13）；5 项 Tab Bar。
- **手机云平台**：顶栏改 iOS 导航栏（44 + 材质），侧栏抽屉改 iOS 抽屉（分组列表、行高 48、chevron），概览指标卡改 2×2 分组卡，按钮胶囊化，库存详情保持底部 sheet 并加 grabber。
- **手机项目仓库**：浅色 iOS 分组列表风格：项目选择行、摘要分组卡、容器行为分组列表（右侧 chevron + 已用/容量）、3D 工具条改 iOS 材质小工具条（4 个按钮，44 高）；各编辑 sheet 加 grabber 与 10 圆角。
- 桌面控制台（≥1000px）**不套 iOS 风格**，保持现有浅色信息密集控制台；仅共享颜色语义与可达性规则。

## 4. 验收

- 教程：首次进入自动展示 5 步；可跳过/完成；完成后不再自动出现；设置页可重看；键盘/Escape/焦点可用；390 无溢出。
- 手机 App：390×844 各页截图与现有功能回归（扫码/手动/图片标签/撤销/同步/盒图/仓库入口）；触控 ≥44；无横向溢出；无 pageerror。
- 手机云平台：概览/库存/仓库顶栏、Tab/抽屉、sheet grabber 截图；桌面 1440 保持不变（截图对比）。
- `npm test` 全绿、`npm run build` 成功。
- `prefers-reduced-motion` 下无位移动画；材质背景不使用动画模糊。
