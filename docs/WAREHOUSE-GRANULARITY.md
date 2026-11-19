# 仓库库位精度（locationMode）与手机端安放规范

现场流程：一次录几十盒 → 装箱进冰箱 → 继续录下一批。因此「建容器/放盒子」必须能在手机上完成，并与云端实时同步。本规范新增**可配置库位精度**，让课题组按自己的管理能力选择记录颗粒度。

## 1. 三种精度（项目级设置）

| 值 | 名称 | 记录内容 | 适用 |
| --- | --- | --- | --- |
| `slot` | 按格位（默认，最细） | 层 + 行 + 列 + 叠 | 管理严格、要求每盒可精确定位 |
| `shelf` | 按层/区 | 只记录在哪一层；层可命名为「上半区 / 下半区 / 第 1 区」等 | 按半个/三分之一冰箱、按层管理 |
| `container` | 按冰箱 | 只记录在哪台冰箱/容器 | 只要求知道在哪个冰箱 |

- 项目新增字段 `locationMode`；**历史项目缺省视为 `slot`**（向后兼容）。
- 精度只在「项目设置」修改，需团队管理员或项目管理员权限。
- **提高精度**（container→shelf→slot）时，若项目下已有安放中的盒子，拒绝并提示「请先移出已安放的盒子，再提高库位精度」；降低精度允许，已有数据保留但展示/校验按新精度。
- 精度是**项目级**，同一团队的多个项目可各自不同。

## 2. 数据形状

安放（placement）：

```jsonc
// slot
{ "containerId": "c1", "shelfId": "s2", "row": 0, "col": 3, "stack": 1 }
// shelf
{ "containerId": "c1", "shelfId": "s2" }
// container
{ "containerId": "c1" }
```

- 盒子 `location` 字段按精度生成：
  - slot：`{freezer: 容器名, rack: 层名, shelf: "行x / 列y / 叠z"}`
  - shelf：`{freezer: 容器名, rack: 层名, shelf: ""}`
  - container：`{freezer: 容器名, rack: "", shelf: ""}`
- 已有 `placementHistory` 保留，`from/to` 结构不变（coarse 模式可缺字段）。

## 3. 容量与占用规则

- `slot`：沿用现状——每个格位 1 盒，位置键 `shelfId:row:col:stack` 不能被占两次。
- `shelf`：每层容量 = `rows × cols × stacks`；同层盒子数达到容量即满，不再要求具体行列。
- `container`：容器容量 = `capacity(container)`；总数达到上限即满。
- `PACK_BOXES` 按项目 `locationMode` 校验：字段是否齐全/合法、目标层或容器存在、容量、版本冲突、同项目；slot 额外校验位置唯一。
- 批量安放必须原子：任一盒失败整批不写。
- `UPDATE_CONTAINER`：已有盒子的位置必须仍然合法（shelf 模式要求层仍存在且数量不超新容量；container 模式要求总数不超新容量；slot 沿用 `fits`）。

## 4. `shared/warehouse.mjs` 接口

- `locationPrecision(mode)`：`slot=2, shelf=1, container=0`，未知按 slot。
- `placementLabel(container, placement)`：按 placement 实际字段输出（有 row 则全标签，否则 `容器 / 层`，再否则 `容器`）。
- `packingPlan(container, boxes, selectedIds, order, startKey, mode = "slot")`：
  - slot：现状逻辑不变。
  - shelf：`startKey` 可为 `shelfId`（空则从第一层）；按 `order`（row/stack）顺序填充各层，返回 `{boxId, shelfId, expectedBoxVersion}`；容量不足报 CAPACITY。
  - container：返回 `{boxId, expectedBoxVersion}`，总数超容量报 CAPACITY。
- `CREATE_PROJECT` / `UPDATE_PROJECT` 接受并校验 `locationMode`；`UPDATE_PROJECT` 执行精度升级限制与降级保留。
- `PACK_BOXES` / `UPDATE_CONTAINER` / `updateLocation` 按上述规则改造。
- 其他操作（归集、创建/停用容器、移出）保持不变。

## 5. 界面（Warehouse.jsx / Container3D.jsx）

**项目设置**：新增「库位精度」单选/分段选择，三项带一句说明；已有安放盒子时提高精度按钮需禁用并提示原因。

**顺序安放面板**按精度切换：

- `slot`：保持现状（3D/格位图选起始格位、逐盒预览清单、位置标签）。
- `shelf`：
  - 选择「起始层/区」（select，含每层当前盒数/容量）；3D 点击层可选中该层；
  - 预览清单每行显示「盒名 → 第 N 层（区名）」；确认安放文案「确认安放 N 盒到 <容器>」；
  - 不显示行列叠选择器和逐层格位图（可保留只读的层容量条）。
- `container`：
  - 只需确认「安放 N 盒到 <容器名>」，显示当前 N/容量；
  - 不显示起始格位与格位图。

**3D（Container3D）**：

- `slot`：现状（格位方块、选中格位、预览金色）。
- `shelf`：隐藏格位方块；每层显示半透明填充（已用比例着色）+ 画布文字标签「第2层 · 12/26 盒」；点击层选择该层并高亮；触摸拖动仍旋转、双指缩放。
- `container`：只显示容器与总容量标签，不提供格位/层点选。
- 点击判定沿用 pointerdown/pointerup 且位移 < 6px（手机轻点）。
- 移动端 390×844：3D 画布 ≥320px 高，工具条可换行，页面无横向溢出。

**容器内样本盒表**：coarse 模式位置列显示「容器 / 层」或「容器」，不出现空的行列叠。

## 6. 手机端入口

- 手机录入页（App 底部导航）在团队云模式下新增第 5 项「仓库」：点击进入云端「项目仓库」；只有 Portal 传入 `onWarehouse` 时显示，独立 PWA 不显示。
- 满盒提示弹窗增加次要按钮「去仓库安放」（同样仅云模式显示）。
- 手机云平台「项目仓库」页：容器卡片单列，3D 与安放面板可用；从仓库返回后可继续录入。

## 7. 验收（必须）

- `npm test` 全绿（新增：三种精度建项目/升级受限/降级保留、shelf 容量与标签、container 容量、slot 兼容、UPDATE_CONTAINER 按精度校验）。
- 桌面与 390×844：三种精度各做一次「建项目 → 建容器（2–3 层）→ 选盒 → 预览 → 确认 → 云端可见」。
- 手机 3D：轻点选层/格位有高亮，拖动旋转不误触选择；无横向溢出。
- `node scripts/e2e-warehouse.mjs` 仍 13/13（slot 兼容）。
