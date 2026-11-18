import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createPlatform } from "../server/platform.mjs";
const password = "test-password-123456";
const operation = (type, data, extra = {}) => ({
  id: randomUUID(),
  deviceId: "phone-a",
  at: new Date().toISOString(),
  type,
  data,
  ...extra,
});
function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "cryokeep-platform-"));
  const p = createPlatform(dir);
  t.after(() => {
    p.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return p;
}
const user = (p, name) =>
  p.register({ name, email: `${name}@test.example`, password });
const invite = (p, owner, team, member, role) =>
  p.join(member, {
    invitation: p.invite(owner, team.id, { email: member.email, role })
      .invitation,
  });

test("accounts, sessions and two teams remain isolated even with identical client IDs", (t) => {
  const p = fixture(t),
    a = user(p, "alice"),
    b = user(p, "bob");
  assert.throws(
    () => p.register({ name: "a", email: a.email, password }),
    /已注册/,
  );
  assert.throws(
    () => p.login({ email: a.email, password: "incorrect-password" }),
    /邮箱或密码错误/,
  );
  assert.equal(p.login({ email: a.email, password }).id, a.id);
  const secret = p.session(a);
  assert.equal(p.authenticate(secret).id, a.id);
  p.logout(secret);
  assert.throws(() => p.authenticate(secret), /请登录/);
  const ta = p.createTeam(a, { name: "Alpha" }),
    tb = p.createTeam(b, { name: "Beta" });
  const op = operation(
    "CREATE_BOX",
    { id: "same-box", name: "A", rows: 1, cols: 2 },
    { actorId: b.id, operator: "forged" },
  );
  p.operations(a, ta.id, op);
  p.operations(b, tb.id, op);
  assert.equal(p.teamDB(ta.id).read().boxes[0].ownerUserId, a.id);
  assert.equal(p.teamDB(ta.id).read().boxes[0].operator, "alice");
  assert.throws(() => p.access(b, ta.id), /没有访问/);
  assert.throws(() => p.operations(b, ta.id, op), /没有访问/);
  assert.equal(p.teamDB(ta.id).read().revision, 1);
  assert.equal(p.operations(a, ta.id, op).replayed, true);
  assert.throws(
    () =>
      p.operations(a, ta.id, { ...op, data: { ...op.data, name: "changed" } }),
    /标识冲突/,
  );
});
test("invitations are bound to email, expire, reserve seats, and enforce role boundaries", (t) => {
  const p = fixture(t),
    a = user(p, "alice"),
    b = user(p, "bob"),
    c = user(p, "carol");
  const team = p.createTeam(a, { name: "A" });
  const issued = p.invite(a, team.id, { email: b.email, role: "admin" });
  assert.throws(() => p.join(c, { invitation: issued.invitation }), /不属于/);
  p.join(b, { invitation: issued.invitation });
  assert.throws(() => p.join(b, { invitation: issued.invitation }), /已使用/);
  assert.throws(
    () => p.invite(b, team.id, { email: c.email, role: "admin" }),
    /只有负责人/,
  );
  assert.throws(
    () => p.updateMember(b, team.id, { userId: a.id, role: "viewer" }),
    /不能修改/,
  );
  p.updateMember(a, team.id, { userId: b.id, role: "viewer" });
  assert.throws(
    () =>
      p.operations(
        b,
        team.id,
        operation("CREATE_BOX", { id: "b", name: "B", rows: 1, cols: 1 }),
      ),
    /只读/,
  );
  assert.throws(
    () => p.invite(b, team.id, { email: c.email, role: "recorder" }),
    /仅团队/,
  );
  const expired = p.invite(a, team.id, { email: c.email, role: "recorder" });
  p.db.prepare("UPDATE invites SET expires=0 WHERE email=?").run(c.email);
  assert.throws(() => p.join(c, { invitation: expired.invitation }), /已过期/);
  p.updateMember(a, team.id, { userId: b.id, role: "remove" });
  assert.throws(() => p.access(b, team.id), /没有访问/);
  p.db.prepare("UPDATE teams SET seats=2 WHERE id=?").run(team.id);
  p.invite(a, team.id, { email: b.email, role: "recorder" });
  assert.throws(
    () => p.invite(a, team.id, { email: c.email, role: "recorder" }),
    /名额已满/,
  );
});
test("inventory is authorized, versioned, replay safe and auditable; expired subscription is read only", (t) => {
  const p = fixture(t),
    a = user(p, "alice"),
    b = user(p, "bob"),
    c = user(p, "carol");
  const team = p.createTeam(a, { name: "A" });
  invite(p, a, team, b, "recorder");
  invite(p, a, team, c, "manager");
  p.operations(
    b,
    team.id,
    operation("CREATE_BOX", { id: "b", name: "B", rows: 1, cols: 2 }),
  );
  const add = operation("ADD_SAMPLE", {
    id: "s",
    boxId: "b",
    slot: 0,
    code: "0001",
    source: "manual",
  });
  assert.throws(() => p.operations(a, team.id, add), /另一位成员/);
  p.operations(b, team.id, add);
  assert.throws(
    () =>
      p.operations(
        b,
        team.id,
        operation(
          "SET_INVENTORY",
          {
            sampleId: "s",
            expectedVersion: 0,
            status: "stored",
            reason: "test",
          },
          { manageInventory: true },
        ),
      ),
    /仅库存/,
  );
  const stored = operation("SET_INVENTORY", {
    sampleId: "s",
    expectedVersion: 0,
    status: "stored",
    reason: "核对入库",
  });
  assert.throws(() => p.operations(c, team.id, stored), /登记冰箱/);
  p.operations(
    c,
    team.id,
    operation(
      "SET_LOCATION",
      { boxId: "b", freezer: "F1", rack: "R1", shelf: "1", expectedVersion: 0 },
      { deviceId: "manager-pc" },
    ),
  );
  assert.throws(
    () =>
      p.operations(
        c,
        team.id,
        operation("SET_LOCATION", {
          boxId: "b",
          freezer: "F2",
          expectedVersion: 0,
        }),
      ),
    /位置已被/,
  );
  p.operations(c, team.id, stored);
  assert.equal(p.operations(c, team.id, stored).replayed, true);
  const checkout = operation("SET_INVENTORY", {
    sampleId: "s",
    expectedVersion: 1,
    status: "checked_out",
    reason: "张三领用",
  });
  p.operations(c, team.id, checkout);
  assert.throws(
    () => p.operations(a, team.id, { ...checkout, id: randomUUID() }),
    /已被其他成员/,
  );
  assert.throws(
    () =>
      p.operations(
        b,
        team.id,
        operation("UNDO_LAST", { boxId: "b", sampleId: "s" }),
      ),
    /不能撤销/,
  );
  const state = p.teamDB(team.id).read();
  assert.equal(state.samples[0].inventoryHistory.length, 2);
  assert.equal(state.samples[0].inventoryStatus, "checked_out");
  assert.equal(
    p.audit(a, team.id).operations.filter((op) => op.type === "SET_INVENTORY")
      .length,
    2,
  );
  p.db.prepare("UPDATE teams SET expires=0 WHERE id=?").run(team.id);
  assert.equal(p.access(a, team.id).id, team.id);
  assert.throws(
    () =>
      p.operations(
        a,
        team.id,
        operation("CREATE_BOX", { id: "c", name: "C", rows: 1, cols: 1 }),
      ),
    /订阅已到期/,
  );
  assert.throws(
    () => p.invite(a, team.id, { email: "new@test.example", role: "viewer" }),
    /订阅已到期/,
  );
});
