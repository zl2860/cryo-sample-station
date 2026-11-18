# 平台运营后台 API 契约（v1）

面向平台运营人员（非团队用户）。所有接口返回 JSON，同源校验与团队 API 一致；
写操作必须带请求头 `X-CryoKeep-Client: web`。

运营后台是否可用取决于服务端环境变量 `OPERATOR_TOKEN`（至少 16 字符）：
未设置时运营接口返回 503「运营后台未启用」。

## 会话

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/platform/login` | body `{token}`；成功设置 HttpOnly Cookie `cryokeep_operator`（30 天），返回 `{ok:true, plans:[Plan]}`；token 错误 401，未启用 503，限流 429 |
| GET | `/api/platform/session` | 已登录 `{ok:true}`，否则 401 |
| POST | `/api/platform/logout` | 清除 Cookie，`{ok:true}` |

## 数据

`Plan` 形状（来自 `shared/plans.mjs`）：
`{id,name,seats,days,price,features:string[]}`

**GET `/api/platform/overview`**

```json
{
  "teams": 12, "active": 3, "trial": 8, "suspended": 1,
  "expiringSoon": 2, "members": 34, "samples": 1280,
  "boxes": 96, "projects": 7, "containers": 5
}
```

- `expiringSoon`：trial/active 且 7 天内到期。
- 样本/盒子/项目/容器数来自各团队快照；容器数只计未停用容器。

**GET `/api/platform/teams`**

```json
{
  "teams": [{
    "id": "uuid", "name": "某某实验室", "plan": "trial",
    "status": "trial|active|suspended", "expires": 1796172413214,
    "seats": 5, "createdAt": "2026-11-18T00:46:53.214Z",
    "members": 3, "invites": 1, "samples": 24, "boxes": 12,
    "projects": 1, "containers": 2, "lastActivity": "2026-11-18T08:53:00.000Z"
  }]
}
```

按创建时间倒序。`lastActivity` 为团队最近一次样本操作的 `received_at`，没有则为 null。

**GET `/api/platform/audit`**

```json
{ "actions": [{ "id": 1, "teamId": "uuid", "teamName": "某某实验室",
  "action": "SUBSCRIPTION|DELETE_TEAM", "detail": "active, 365 天, 20 名额, standard",
  "actor": "platform-operator", "at": "2026-11-19T00:00:00.000Z" }] }
```

最近 100 条运营动作，倒序。

**GET `/api/platform/plans`** → `{ "plans": [Plan] }`

## 操作

**POST `/api/platform/teams/:id/subscription`**

body：`{ status, days, seats, plan }`

- `status` ∈ `trial | active | suspended`
- `days` 1–3660 整数；`seats` 1–10000 整数；`plan` ∈ `trial|standard|pro|custom`
- 名额不得小于「现有成员数 + 未使用未过期邀请数」
- 效果：设置 `status/expires(=now+days)/seats/plan`，写团队审计与平台运营日志
- 返回 `{ team }`（团队对象，含 plan）

**POST `/api/platform/teams/:id/delete`**

body：`{ confirmName }`（必须与团队名完全一致）

- 删除团队数据库文件、成员、邀请、团队审计与团队记录，写平台运营日志
- 返回 `{ ok: true }`

## 团队数据导出（团队侧）

**GET `/api/export`**（团队负责人/管理员）

返回 `cryokeep-team-<id>.json` 下载，内容：

```json
{ "exportedAt": "ISO", "team": {...,"plan":...}, "members": [...],
  "state": { "samples": [], "boxes": [], "projects": [], "containers": [], ... },
  "audit": { "account": [], "operations": [] } }
```

团队 API 的其他变化：`/api/me` 与 `/api/team` 返回的团队对象新增 `plan` 字段。
