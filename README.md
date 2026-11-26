# 冻存助手 · CryoKeep

面向实验室的冻存样本管理产品：操作员用手机 App 逐管扫码/文字录入并装盒，团队在云端管理样本库存、成员权限与项目仓库，项目管理员把样本盒按顺序安放到可自定义层、行、列、叠高的冻存容器中，并以透明 3D 视角规划库位。

## 功能

**手机录入 App（PWA）**

- 条码 / 二维码连续识别，逐格入盒；手写或印刷标签可切换文字识别。
- 图片标签：标签本身就是一张图时，拍照/选图后直接作为该管标签入格（不做 OCR），本地保存并同步云端，样本详情与 CSV 可查。
- 首次使用有 5 步导航教程（顶部信息 / 取景区 / 盒图 / 底部导航 / 操作条），设置里可重看；手机云平台左侧抽屉「使用指南」提供 7 步流程说明与一键重播教程。
- 手机端界面采用 iOS/SwiftUI 风格（系统字体、分组列表、胶囊按钮、材质 Tab Bar、圆角 sheet 与 grabber）。
- 1–16 行 × 1–16 列的盒型，盒图与实物标签一一对应；A1 起逐行放管，满盒自动提示换盒。
- 空标签占格、重复编号拦截、撤销上一管、编号修订历史、编号位数/前缀/纯数字校验。
- 每管先写入本机 IndexedDB 再异步同步，断网可继续，恢复后幂等补传；同步失败与冲突有明确处理入口。
- 深色低干扰界面，适配 Android Chrome 与 iPhone Safari，可“安装应用 / 添加到主屏幕”后全屏离线打开；Android 支持硬件返回键逐层关闭弹层、系统条码识别与补光/锁焦。

**云端管理平台（多团队 SaaS）**

- 账户注册/登录、团队空间、邀请与角色（负责人 / 管理员 / 库存管理员 / 录入员 / 只读）。
- 样本库存：搜索、状态与项目筛选、批次流转（待入库 / 在库 / 已领用 / 已耗尽 / 已销毁）、流转历史、CSV 导出。
- 项目仓库：项目归集样本盒、容器 DIY（层/行/列/叠高）、3D 库位规划、顺序安放与移出、历史记录。
- 手机端仓库全部编辑操作使用弹层（新建/设置项目、容器设计器、归集、三步安放向导），页面约 1.3 屏，底部常驻操作条；容器逐层可「复制上一层」。
- 顺序安放的内联 3D 与主仓库视图一致（门/方向箭头/HUD），可一键进入全屏 3D 直接点选位置；双半圆弧拨盘位于 3D 下方首屏可达，座位图在其后；选好 N 盒后点起始位即可按「竖叠成列（默认）/逐行铺满」成组高亮并直接确认安放。
- 项目仓库支持批量移出：容器内多选样本盒后填一次原因即可整批移出。3D 视图带放大标签、方向箭头与已用/总量 HUD，并支持按样品编号或盒名搜索定位到具体位置。
- 库位精度可选：按格位（最细）/ 按行 / 按列 / 按层区（半个、三分之一冰箱可按层命名）/ 按冰箱；由项目自行选择，已有安放时不允许提高精度。手机端仓库采用弹层式操作（新建项目、容器、归集、分步安放），无需长页面滚动；容器逐层可复制上一层参数；3D 可轻点选层/行/列。
- 操作记录、订阅与用量、到期只读保护。
- 新团队上手引导、套餐展示、样本 CSV 与团队数据 JSON 导出。
- 平台运营后台 `/platform`：令牌登录、团队列表与用量、开通/续期/暂停/删除团队、运营记录；也可用 `npm run subscription` 命令行操作。

**项目仓库 3D（核心能力）**

1. 创建项目并指定项目管理员，把各成员录入的样本盒归集到项目（新盒录入时可直接选项目）。
2. 新增容器（如冰箱）：1–20 层，每层独立设置 1–16 行 × 1–16 列 × 1–10 叠高，单容器最多 5,000 盒位。
3. 透明 3D 预览：拖动旋转、滚轮/双指缩放、自动旋转、正面/俯视视图、逐层查看、线框透明度调节；WebGL 不可用时降级为逐层格位图。
4. 选择待安放样本盒，指定铺位顺序（先逐行铺满再叠高 / 先叠满当前行列再换列）与起始格位，生成金色预置清单，确认后一次性事务写入；冲突、越界、跨项目会整批拒绝。
5. 一个项目可管理多个容器；已占用的层和格位不会被缩小布局删除；每次安放/移出保留操作人和原因；容器空置后可停用并保留历史。

## 快速开始

要求 Node.js 22.13+（推荐 24+）。文字识别依赖 macOS 的 Apple Vision，需要 Xcode 命令行工具；条码、手动录入在其他平台可用。

```sh
npm install
npm run build
SAAS_MODE=1 DATA_DIR=.data/teams PORT=8788 npm start
```

打开 <http://127.0.0.1:8788> 注册账户并创建团队。

**本机演示数据**：双击项目目录中的 `打开项目仓库.command`，会在 8788 端口启动演示服务（数据在 `.data/warehouse-preview`），并打开浏览器。演示账号：

```
demo@cryokeep.example
CryoKeep-Demo-2026
```

演示团队「项目仓库演示 · 测试数据」已包含 12 个样本盒、2 个容器和已安放的盒位，可直接体验 3D 仓库。运营后台：<http://127.0.0.1:8788/platform>，令牌 `CryoKeep-Operator-2026`（仅本机演示）。

## 手机 App（PWA：Android / iPhone）

手机端是可安装的 PWA（网页应用），不是 App Store / 安卓商店安装包；Android 与 iPhone 用同一套界面与数据，安装后都是桌面图标 + 全屏运行。没有苹果手机也可以使用：Android 用 Chrome 打开团队 HTTPS 地址，按「安装应用 / 添加到主屏幕」安装后即可扫码、文字录入。

```sh
npm run qa        # 或双击 打开项目仓库.command（演示数据，端口 8788）
npm run phone     # 生成临时 HTTPS 地址（trycloudflare），写入 .data/phone-test-url.txt 并生成二维码
```

> 相机、麦克风与「安装到主屏幕」都要求**受信任的 HTTPS 地址**；本机 `http://127.0.0.1` 只适用于电脑。临时隧道地址每次运行都会变化且没有可用性保证，正式使用请按 [deploy/README.md](deploy/README.md) 配置自己的 HTTPS 域名。

### Android（Chrome / 华为/小米等 Chromium 内核浏览器）

1. 用 Chrome 打开命令输出的 `https://…trycloudflare.com` 地址，用 `demo@cryokeep.example / CryoKeep-Demo-2026` 登录（或注册自己的团队），选择团队后自动进入扫码录入。
2. 点右上角「⋮」→「安装应用」或「添加到主屏幕」；也可在录入 App「设置 → 关于 → 手机安装」点「安装到主屏幕」（Chrome 支持一键安装时会显示该按钮）。
3. 从桌面「冻存助手」图标打开即全屏运行；再次打开直接进入录入页。
4. Android 独有支持：系统返回键先关弹层/相机/抽屉、再退回录入页；扫码优先使用系统 `BarcodeDetector`（比纯 JS 解码省电）；补光灯与手动锁焦可用；下拉刷新已禁用，避免长时录入误刷新。

### iPhone（Safari）

1. Safari 打开 HTTPS 地址并登录，选择团队后自动进入扫码录入。
2. 点 Safari「分享」→「添加到主屏幕」。
3. 从桌面图标打开即为全屏 App；再次打开直接进入录入页。

- 摄像头扫码、文字识别需要在真机上验收，桌面截图无法代替；验收步骤见 [docs/ANDROID-TEST.md](docs/ANDROID-TEST.md) 与 [docs/IPHONE-TEST.md](docs/IPHONE-TEST.md)。
- 如果需要真正的 .apk / .aab（应用商店或企业分发）安装包，需要再加一层原生壳（如 Capacitor）与 Android/Apple 签名证书，属于后续交付项；当前手机交付形态是可离线打开的 PWA。

## 开发与测试

```sh
npm run dev      # 前端 5173 + 服务端 8787
npm test         # 单元/集成测试（67 项）
npm run build    # 生产构建到 dist/
```

本地 QA 环境（独立演示数据 + 截图工具，供界面验收与回归）：

```sh
npm run build
npm run qa                          # http://127.0.0.1:8790, warehouse@cryokeep.example / CryoKeep-QA-2026
                                    # 运营后台 http://127.0.0.1:8790/platform，令牌 CryoKeep-Operator-2026
npm run qa -- --reset               # 从 .data/warehouse-preview 重新播种演示数据
npm run phone                       # 为手机测试生成临时 HTTPS 隧道地址与二维码
npm run shots -- --out /tmp/ui      # 桌面 + 手机全页面截图
node scripts/e2e-warehouse.mjs      # 仓库链路端到端检查（建盒 → DIY 容器 → 预览 → 安放 → 移出）
node scripts/android-audit.mjs           # Android 视口回归（412）、PWA 安装性、返回键
node scripts/android-audit.mjs --width 360  # 360 窄屏 Android 回归
```

使用 Vite 开发服务对接 QA 数据：

```sh
API_TARGET=http://127.0.0.1:8790 DEV_PORT=5174 npx vite
npm run shots -- --base http://127.0.0.1:5174 --out /tmp/ui
```

## 目录结构

```
src/            前端
  Portal.jsx      云平台入口（登录、团队、概览、库存、成员、订阅、操作记录、上手引导）
  Platform.jsx    平台运营后台（/platform：团队、套餐、订阅、删除、运营记录）
  App.jsx         录入 App（盒图、扫码、离线保存）；embedded 模式供云平台专注录入
  Warehouse.jsx   项目仓库：项目、容器 DIY、顺序安放
  Container3D.jsx three.js 透明容器与 OrbitControls 交互
  style.css / portal.css / warehouse.css / entry-modes.css
shared/         前后端共用领域逻辑（样本盒、扫描门控、仓库排布）
server/         Node HTTP 服务、SQLite、多团队平台、Apple Vision OCR 桥接
tests/          node:test 测试
scripts/        启动、QA、截图、端到端、备份、订阅管理
docs/           运营手册、平台 API、仓库精度/弹层/图片标签、Android/iOS 适配与 UI 审计
deploy/         Docker Compose + Caddy 部署说明
DESIGN.md       界面与文案规范（云平台浅色 / 录入 App 深色 / 弹层与动效 / iOS 适配）
.dsh/skills/    项目 UI skill、UI Skills 基线与 SwiftUI 模式（ui-skills.com、dimillian/skills）
```

## 部署

单台云主机使用 Docker Compose + Caddy 自动 HTTPS，详见 [deploy/README.md](deploy/README.md)。当前交付不包含真实公网域名、自动收款、邮件验证或云 OCR；正式开放前需完成 [deploy/README.md](deploy/README.md) 中列出的剩余工作。

## 已知限制

- 3D 仓库用于库位规划，不校验实物尺寸（层高单位是“可叠盒数”，不是厘米）。
- 文字识别依赖 macOS Apple Vision；Linux 容器会明确提示不可用，需接入独立 OCR 服务。
- 邀请码仅绑定邮箱但未做邮箱验证；邮箱验证、找回密码、在线支付尚未接入。
- 登录限流按直连 IP 计数，反向代理后需配置受信代理的分用户限流。
- 单进程 SQLite 架构适合早期受控试用，规模增长后需迁移 PostgreSQL 并拆分快照接口。
- 尚未做实体 Android / iPhone 摄像头、麦克风、冷库环境与长时间连续录入的性能验收；验收清单见 docs/ANDROID-TEST.md 与 docs/IPHONE-TEST.md。
- 暂无 .apk / .aab 安装包：手机端以 PWA 安装（Android Chrome「安装应用」）交付；应用商店分发需 Capacitor 原生壳与签名证书。
