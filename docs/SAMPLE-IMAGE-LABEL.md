# 图片标签（上传图片 = 直接用图片作为该管标签）

用户澄清：录入页的「上传图片 / 拍照」不再是为了 OCR 识别，而是**直接把图片作为这一管的标签记录**。文字识别仍只属于「手写/文字」模式里的「拍摄识别」，两者互不替代。

## 1. 行为

- 条码/语音等模式的取景区下方提供「上传图片」按钮：选择相册图片或拍照（iOS 文件选择器可直接调相机），图片压缩后作为**下一格**的标签记录，立即入格；不调用 OCR，不产生文字编号。
- 入格后：盒图该格显示图片缩略标记；样本详情显示原图（可查看/替换/补编号）；最近编号显示「图片标签」。
- 来源统计记为「图片」；CSV「录入方式」= 图片，并新增「标签图片」列（云端文件地址，空则不填）。
- 「手写/文字」模式保留原有「拍摄识别」/「上传图片识别」的 OCR 流程，文案明确写「识别编号」，与图片标签区分。
- 图片标签可以先于编号存在，后续可通过「编辑编号」补录（补录后 source 变为 manual，图片保留）。
- 无图片或读取失败时给出可操作错误，不占格。

## 2. 数据形状

样本新增可选字段：

```jsonc
"source": "photo",
"image": { "id": "uuid", "ext": "jpg", "width": 1280, "height": 960 }
```

- `photo` 允许 `code: null`（与 `blank` 不同：blank 是“没有标签”，photo 是“标签就是这张图”）。
- 本地未同步时样本 `image` 可带 `localId`（IndexedDB 附件表主键），同步成功后替换为服务端 `id/ext`。
- `image` 仅允许由服务端上传接口返回的 `id/ext` 或本地 `localId`；其他字段忽略。

## 3. 服务端

在团队数据目录下保存文件：`DATA_DIR/attachments/<teamId>/<imageId>.<ext>`（legacy 模式 `<teamId>=local`）。

**POST `/api/attachments`**（要求登录 + `X-Team-Id`，写操作 CSRF 头同现有）

```json
{ "dataUrl": "data:image/jpeg;base64,..." }
```

- 仅允许 `image/jpeg|png|webp`；解码后单文件 ≤ 2 MB；先由客户端压缩到长边 ≤1280、JPEG 质量 0.8。
- 校验团队写权限（团队存在、成员、订阅可写）。
- 返回 `{ "image": { "id": "uuid", "ext": "jpg", "url": "/api/attachments/<teamId>/<id>.jpg" } }`。

**GET `/api/attachments/<teamId>/<file>`**

- 要求登录；校验当前用户属于该团队（`platform.access` 逻辑），否则 403。
- 返回文件，`Cache-Control: private, max-age=31536000, immutable`。
- 文件不存在 404。

**操作校验**：`ADD_SAMPLE` / `EDIT_SAMPLE` 的 `data.image` 若存在，服务端确认 `<id>.<ext>` 文件属于该团队且存在，否则 409「标签图片不存在，请重新上传」。

## 4. 手机端

- 新增附件存储（IndexedDB store `attachments`：`{localId, dataUrl, createdAt}`）。
- 录入流程：选图 → canvas 压缩 → 预览弹层（图片 + 「作为本管标签」主按钮 + 可选编号输入）→ 确认后立即入格（source=photo, code 为空或填写的编号）。
- 离线：先写本地样本 + 附件，outbox 中的操作携带 `image.localId`；同步时先 POST `/api/attachments`，成功后把操作里的 `image` 换成服务端 id 再提交。上传失败保留待同步，不丢图。
- 显示：盒图图片格用缩略图/图标区分；样本详情显示原图（本地 Blob 或服务端 URL）；「最近编号」显示「图片标签」。
- CSV 增加「标签图片」列（服务端 URL；本地未同步时留空）。

## 5. 云平台

- 样本详情弹层显示标签图片（懒加载，max-height 240px，点击放大到新窗口/全屏预览）；无图不显示占位。
- 样本库存表可加图片小图标（有图时），点击查看详情即可看图。
- 权限与现有样本详情一致；跨团队图片 403。

## 6. 验收

- `npm test` 全绿，新增：photo source 允许 code null、image 字段校验、附件上传/读取/跨团队 403/超限/非法类型、同步后 image 替换。
- 手机 390×844：选图 → 预览 → 入格（不触发 OCR）→ 盒图显示图片格 → 样本详情看图 → 断网录一张 → 恢复后云端可见图片。
- 手写模式「拍摄识别」仍走 OCR，文案不混淆。
- 云端样本详情显示图片；CSV「标签图片」列有值；无图样本为空。
