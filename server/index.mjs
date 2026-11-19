import http from "node:http";
import https from "node:https";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createPlatform, HttpError } from "./platform.mjs";
import { createDatabase } from "./database.mjs";
import { DomainError, normalizeImage } from "../shared/model.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.DATA_DIR || path.join(root, ".data");
await mkdir(dataDir, { recursive: true });
// Image-label attachments live outside the SQLite snapshots so they can be
// streamed with immutable caching. Filenames are always server-issued UUIDs.
const ATTACHMENT_MAX_BYTES = 2 * 1024 * 1024;
const ATTACHMENT_FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
const IMAGE_MIME_EXT = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const ATTACHMENT_MIME = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
const attachmentDir = (teamId) => path.join(dataDir, "attachments", teamId);
const attachmentUrl = (teamId, image) =>
  `/api/attachments/${teamId}/${image.id}.${image.ext}`;
const decodeImageDataUrl = (dataUrl) => {
  if (typeof dataUrl !== "string" || !dataUrl)
    throw new HttpError(400, "请选择要上传的图片");
  const match =
    /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      dataUrl,
    );
  if (!match) throw new HttpError(400, "仅支持 JPEG、PNG 或 WebP 图片");
  const data = Buffer.from(match[2], "base64");
  if (!data.length) throw new HttpError(400, "图片数据无效");
  if (data.length > ATTACHMENT_MAX_BYTES)
    throw new HttpError(413, "图片不能超过 2MB，请压缩后重试");
  return { data, ext: IMAGE_MIME_EXT[match[1]] };
};
async function saveAttachment(teamId, dataUrl) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(teamId))
    throw new HttpError(400, "团队标识无效");
  const { data, ext } = decodeImageDataUrl(dataUrl);
  const id = randomUUID();
  const directory = attachmentDir(teamId);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, `${id}.${ext}`), data);
  return { id, ext, url: attachmentUrl(teamId, { id, ext }) };
}
// ADD_SAMPLE/EDIT_SAMPLE may only reference an attachment that already exists
// in this team's directory; the returned normalized image lets the server add
// the canonical relative URL before the operation is persisted.
function validateOperationImage(teamId, type, data) {
  if (type !== "ADD_SAMPLE" && type !== "EDIT_SAMPLE") return null;
  if (
    !data ||
    typeof data !== "object" ||
    data.image === undefined ||
    data.image === null
  )
    return null;
  const image = normalizeImage(data.image);
  if (!image?.id || !image.ext)
    throw new HttpError(409, "标签图片不存在，请重新上传");
  const file = `${image.id}.${image.ext}`;
  if (
    !ATTACHMENT_FILE.test(file) ||
    !existsSync(path.join(attachmentDir(teamId), file))
  )
    throw new HttpError(409, "标签图片不存在，请重新上传");
  return { ...image, url: attachmentUrl(teamId, image) };
}
async function sendAttachment(res, teamId, file) {
  if (!ATTACHMENT_FILE.test(file) || !/^[A-Za-z0-9_-]{1,80}$/.test(teamId))
    return json(res, 404, { error: "图片不存在" });
  const filename = path.join(attachmentDir(teamId), file);
  if (!existsSync(filename)) return json(res, 404, { error: "图片不存在" });
  const data = await readFile(filename);
  res.writeHead(200, {
    "content-type": ATTACHMENT_MIME[file.split(".").pop()],
    "content-length": data.length,
    "cache-control": "private, max-age=31536000, immutable",
  });
  res.end(data);
}
const saas =
  process.env.SAAS_MODE === "1" ||
  (process.env.SAAS_MODE !== "0" && !process.env.TEAM_TOKEN);
const platform = saas
  ? createPlatform(dataDir, {
      operatorToken: process.env.OPERATOR_TOKEN,
      validateImage: validateOperationImage,
    })
  : null;
const db = saas ? null : createDatabase(path.join(dataDir, "samples.sqlite"));
const host = process.env.HOST || "127.0.0.1",
  port = Number(process.env.PORT || 8787),
  token = process.env.TEAM_TOKEN || "";
if (
  !saas &&
  !["127.0.0.1", "localhost", "::1"].includes(host) &&
  token.length < 16
)
  throw new Error("局域网服务必须设置至少 16 字符的 TEAM_TOKEN");
const ocrBinary = path.join(root, ".data", "vision-ocr");
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
};
const json = (res, status, data) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
};
const body = async (req, max = 6_000_000) => {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max)
      throw new DomainError("图片或数据过大，请缩小后重试", "TOO_LARGE");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};
const publicOrigin = process.env.PUBLIC_ORIGIN
  ? new URL(process.env.PUBLIC_ORIGIN).origin
  : null;
if (saas && !["127.0.0.1", "localhost", "::1"].includes(host) && !publicOrigin)
  throw new Error("公网团队服务必须设置 PUBLIC_ORIGIN 为 HTTPS 网站地址");
if (publicOrigin && !publicOrigin.startsWith("https://"))
  throw new Error("PUBLIC_ORIGIN 必须使用 HTTPS");
const cookie = (secret, remove = false) =>
  `cryokeep_session=${secret}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${remove ? 0 : 604800}${publicOrigin || process.env.TLS_CERT ? "; Secure" : ""}`;
const operatorCookie = (secret, remove = false) =>
  `cryokeep_operator=${secret}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${remove ? 0 : 2592000}${publicOrigin || process.env.TLS_CERT ? "; Secure" : ""}`;
const sessionToken = (req) =>
  (req.headers.cookie || "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith("cryokeep_session="))
    ?.slice("cryokeep_session=".length) || "";
const operatorSessionToken = (req) =>
  (req.headers.cookie || "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith("cryokeep_operator="))
    ?.slice("cryokeep_operator=".length) || "";
const decodeRouteId = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
};
let ocrActive = 0;
async function handler(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/api/health")
      return json(res, 200, {
        ok: true,
        ocr: existsSync(ocrBinary) ? "apple-vision" : null,
        authRequired: saas || !!token,
        mode: saas ? "saas" : "legacy",
      });
    if (url.pathname.startsWith("/api/")) {
      if (
        req.headers.origin &&
        (publicOrigin
          ? new URL(req.headers.origin).origin !== publicOrigin
          : new URL(req.headers.origin).host !== req.headers.host)
      )
        return json(res, 403, { error: "不允许跨站请求" });
      let teamDb = db;
      if (saas) {
        if (
          !["GET", "HEAD"].includes(req.method) &&
          req.headers["x-cryokeep-client"] !== "web"
        )
          return json(res, 403, { error: "请求验证失败，请刷新页面" });
        const input = async (max = 100_000) => {
          const data = JSON.parse((await body(req, max)).toString());
          if (!data || typeof data !== "object" || Array.isArray(data))
            throw new HttpError(400, "请求数据无效");
          return data;
        };
        if (url.pathname.startsWith("/api/platform/")) {
          if (url.pathname === "/api/platform/login" && req.method === "POST") {
            platform.throttle(`operator:${req.socket.remoteAddress}`);
            const payload = await input();
            const secret = platform.operatorLogin(payload.token);
            res.setHeader("Set-Cookie", operatorCookie(secret));
            return json(res, 200, { ok: true, plans: platform.plans() });
          }
          if (
            url.pathname === "/api/platform/session" &&
            req.method === "GET"
          ) {
            platform.operatorAuth(operatorSessionToken(req));
            return json(res, 200, { ok: true });
          }
          if (
            url.pathname === "/api/platform/logout" &&
            req.method === "POST"
          ) {
            platform.operatorAuth(operatorSessionToken(req));
            platform.operatorLogout(operatorSessionToken(req));
            res.setHeader("Set-Cookie", operatorCookie("", true));
            return json(res, 200, { ok: true });
          }
          // Every remaining platform route requires a live operator session.
          platform.operatorAuth(operatorSessionToken(req));
          if (url.pathname === "/api/platform/overview" && req.method === "GET")
            return json(res, 200, platform.platformOverview());
          if (url.pathname === "/api/platform/teams" && req.method === "GET")
            return json(res, 200, { teams: platform.platformTeams() });
          if (url.pathname === "/api/platform/audit" && req.method === "GET")
            return json(res, 200, { actions: platform.platformAudit() });
          if (url.pathname === "/api/platform/plans" && req.method === "GET")
            return json(res, 200, { plans: platform.plans() });
          const subscription = url.pathname.match(
            /^\/api\/platform\/teams\/([^/]+)\/subscription$/,
          );
          if (subscription && req.method === "POST")
            return json(res, 200, {
              team: platform.platformSetSubscription(
                decodeRouteId(subscription[1]),
                await input(),
              ),
            });
          const deletion = url.pathname.match(
            /^\/api\/platform\/teams\/([^/]+)\/delete$/,
          );
          if (deletion && req.method === "POST")
            return json(
              res,
              200,
              platform.platformDeleteTeam(
                decodeRouteId(deletion[1]),
                await input(),
              ),
            );
          return json(res, 404, { error: "接口不存在" });
        }
        if (
          ["/api/auth/register", "/api/auth/login"].includes(url.pathname) &&
          req.method === "POST"
        ) {
          platform.throttle(`auth:${req.socket.remoteAddress}`);
          const payload = await input();
          const user = url.pathname.endsWith("register")
            ? platform.register(payload)
            : platform.login(payload);
          res.setHeader("Set-Cookie", cookie(platform.session(user)));
          return json(res, 200, platform.me(user));
        }
        const secret = sessionToken(req),
          user = platform.authenticate(secret);
        if (req.headers["x-user-id"] && req.headers["x-user-id"] !== user.id)
          throw new HttpError(401, "当前浏览器已切换账户，请刷新后重新验证");
        if (url.pathname === "/api/auth/logout" && req.method === "POST") {
          platform.logout(secret);
          res.setHeader("Set-Cookie", cookie("", true));
          return json(res, 200, { ok: true });
        }
        if (url.pathname === "/api/me" && req.method === "GET")
          return json(res, 200, platform.me(user));
        if (url.pathname === "/api/teams" && req.method === "POST")
          return json(res, 201, {
            team: platform.createTeam(user, await input()),
          });
        if (url.pathname === "/api/invitations/accept" && req.method === "POST")
          return json(res, 200, { team: platform.join(user, await input()) });
        // Attachments are addressed by team id in the path so <img> requests
        // work without custom headers; membership is still enforced here.
        const attachmentRoute = url.pathname.match(
          /^\/api\/attachments\/([^/]+)\/([^/]+)$/,
        );
        if (attachmentRoute && req.method === "GET") {
          const imageTeam = platform.access(
            user,
            decodeRouteId(attachmentRoute[1]),
          );
          return sendAttachment(
            res,
            imageTeam.id,
            decodeRouteId(attachmentRoute[2]),
          );
        }
        const teamId = req.headers["x-team-id"];
        const team = platform.access(user, teamId);
        teamDb = platform.teamDB(team.id);
        if (url.pathname === "/api/attachments" && req.method === "POST") {
          platform.writable(team);
          if (team.role === "viewer")
            throw new HttpError(403, "只读成员不能上传图片");
          const payload = await input(ATTACHMENT_MAX_BYTES * 3);
          return json(res, 201, {
            image: await saveAttachment(team.id, payload.dataUrl),
          });
        }
        if (url.pathname === "/api/team" && req.method === "GET")
          return json(res, 200, {
            team,
            members: platform.members(user, team.id),
          });
        if (url.pathname === "/api/invitations" && req.method === "POST")
          return json(res, 201, platform.invite(user, team.id, await input()));
        if (url.pathname === "/api/members" && req.method === "PATCH")
          return json(
            res,
            200,
            platform.updateMember(user, team.id, await input()),
          );
        if (url.pathname === "/api/audit" && req.method === "GET")
          return json(res, 200, platform.audit(user, team.id));
        if (url.pathname === "/api/export" && req.method === "GET") {
          const exported = platform.exportTeam(user, team.id);
          res.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "content-disposition": `attachment; filename="cryokeep-team-${team.id}.json"`,
            "cache-control": "no-store",
          });
          return res.end(JSON.stringify(exported));
        }
        if (url.pathname === "/api/operations" && req.method === "POST")
          return json(
            res,
            200,
            platform.operations(user, team.id, await input()),
          );
        if (url.pathname === "/api/ocr") {
          platform.writable(team);
          if (team.role === "viewer")
            throw new HttpError(403, "只读成员不能使用录入功能");
        }
      }
      if (!saas && token) {
        const sent = Buffer.from(
            (req.headers.authorization ?? "").replace(/^Bearer /, ""),
          ),
          expected = Buffer.from(token);
        if (sent.length !== expected.length || !timingSafeEqual(sent, expected))
          return json(res, 401, {
            error: "请输入正确的团队连接密钥",
            code: "AUTH",
          });
      }
      if (
        !saas &&
        url.pathname === "/api/attachments" &&
        req.method === "POST"
      ) {
        const payload = JSON.parse((await body(req, 6_000_000)).toString());
        return json(res, 201, {
          image: await saveAttachment("local", payload?.dataUrl),
        });
      }
      if (
        !saas &&
        url.pathname.startsWith("/api/attachments/local/") &&
        req.method === "GET"
      )
        return sendAttachment(
          res,
          "local",
          decodeRouteId(url.pathname.slice("/api/attachments/local/".length)),
        );
      if (url.pathname === "/api/state" && req.method === "GET") {
        const state = teamDb.read();
        return json(
          res,
          200,
          Number(url.searchParams.get("revision")) === state.revision
            ? { unchanged: true, revision: state.revision }
            : { state },
        );
      }
      if (url.pathname === "/api/operations" && req.method === "POST") {
        const action = JSON.parse((await body(req, 100_000)).toString());
        const image = validateOperationImage(
          "local",
          action?.type,
          action?.data,
        );
        if (image) action.data = { ...action.data, image };
        return json(res, 200, teamDb.apply(action));
      }
      if (url.pathname === "/api/ocr" && req.method === "POST") {
        if (!existsSync(ocrBinary))
          return json(res, 503, {
            error: "文字识别服务尚未启用，可先手动输入编号",
            code: "OCR_UNAVAILABLE",
          });
        if (ocrActive >= 2)
          return json(res, 429, { error: "识别服务忙，请稍后重试" });
        const data = await body(req);
        ocrActive++;
        try {
          const result = await new Promise((resolve, reject) => {
            const child = spawn(ocrBinary, [], {
              stdio: ["pipe", "pipe", "pipe"],
            });
            let out = "",
              err = "";
            const timer = setTimeout(() => {
              child.kill();
              reject(new Error("识别超时，请靠近标签重新拍摄"));
            }, 15000);
            child.stdout.on("data", (d) => (out += d));
            child.stderr.on("data", (d) => (err += d));
            child.on("error", (e) => {
              clearTimeout(timer);
              reject(e);
            });
            child.on("close", (code) => {
              clearTimeout(timer);
              if (code !== 0)
                reject(new Error("无法识别这张照片，请重拍或手动输入"));
              else {
                try {
                  resolve(JSON.parse(out));
                } catch {
                  reject(new Error("识别结果无效"));
                }
              }
            });
            child.stdin.on("error", () => {});
            child.stdin.end(data);
          });
          return json(res, 200, result);
        } finally {
          ocrActive--;
        }
      }
      return json(res, 404, { error: "接口不存在" });
    }
    if (!["GET", "HEAD"].includes(req.method))
      return json(res, 405, { error: "请求方式无效" });
    let pathname = decodeURIComponent(url.pathname),
      filename = path.resolve(root, "dist", "." + pathname);
    const staticRoot = path.join(root, "dist");
    if (!filename.startsWith(staticRoot + path.sep))
      filename = path.join(staticRoot, "index.html");
    if (!existsSync(filename) || pathname === "/") {
      if (path.extname(pathname))
        return json(res, 404, { error: "文件不存在" });
      filename = path.join(staticRoot, "index.html");
    }
    const file = await readFile(filename);
    res.writeHead(200, {
      "content-type":
        mime[path.extname(filename)] || "application/octet-stream",
      "cache-control": filename.includes("/assets/")
        ? "public, max-age=31536000, immutable"
        : "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : file);
  } catch (e) {
    if (e instanceof HttpError)
      return json(res, e.status, { error: e.message });
    if (e instanceof DomainError)
      return json(res, 409, {
        error: e.message,
        code: e.code,
        details: e.details,
      });
    if (e instanceof SyntaxError)
      return json(res, 400, { error: "数据格式无效" });
    console.error(e.message);
    return json(res, 500, {
      error: "服务暂时不可用，数据保留在本机，请稍后重试",
    });
  }
}
const server =
  process.env.TLS_CERT && process.env.TLS_KEY
    ? https.createServer(
        {
          cert: await readFile(process.env.TLS_CERT),
          key: await readFile(process.env.TLS_KEY),
        },
        handler,
      )
    : http.createServer(handler);
server.listen(port, host, () =>
  console.log(
    `CryoKeep server: ${process.env.TLS_CERT ? "https" : "http"}://${host}:${server.address().port}`,
  ),
);
process.on("SIGTERM", () =>
  server.close(() => {
    db?.close();
    platform?.close();
    process.exit(0);
  }),
);
