import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createPlatform } from "../server/platform.mjs";
test("operator subscription updates and database backups restore team data", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cryokeep-tools-")),
    source = path.join(dir, "source"),
    dest = path.join(dir, "backup");
  // Use a dedicated temporary database; no production records are changed.
  const mk = spawnSync(process.execPath, [
    "--input-type=module",
    "-e",
    "import{mkdirSync}from'node:fs';mkdirSync(process.argv[1],{recursive:true})",
    source,
  ]);
  assert.equal(mk.status, 0);
  let p = createPlatform(source),
    restored;
  try {
    const user = p.register({
        name: "Test",
        email: "operator@test.example",
        password: "temporary-test-password",
      }),
      team = p.createTeam(user, { name: "Backup Test" });
    p.operations(user, team.id, {
      id: randomUUID(),
      deviceId: "phone",
      type: "CREATE_BOX",
      data: { id: "box", name: "B1", rows: 1, cols: 1 },
    });
    p.operations(user, team.id, {
      id: randomUUID(),
      deviceId: "phone",
      type: "ADD_SAMPLE",
      data: {
        id: "sample",
        boxId: "box",
        slot: 0,
        code: "0001",
        source: "manual",
      },
    });
    const cmd = spawnSync(
      process.execPath,
      ["scripts/subscription.mjs", team.id, "active", "365", "20"],
      { env: { ...process.env, DATA_DIR: source }, encoding: "utf8" },
    );
    assert.equal(cmd.status, 0, cmd.stderr);
    assert.equal(p.access(user, team.id).status, "active");
    assert.equal(p.access(user, team.id).seats, 20);
    assert.equal(p.audit(user, team.id).account[0].action, "SUBSCRIPTION");
    const backup = spawnSync(process.execPath, ["scripts/backup.mjs", dest], {
      env: { ...process.env, DATA_DIR: source },
      encoding: "utf8",
    });
    assert.equal(backup.status, 0, backup.stderr);
    restored = createPlatform(dest);
    assert.equal(restored.access(user, team.id).seats, 20);
    assert.equal(restored.teamDB(team.id).read().samples[0].code, "0001");
    const repeated = spawnSync(process.execPath, ["scripts/backup.mjs", dest], {
      env: { ...process.env, DATA_DIR: source },
      encoding: "utf8",
    });
    assert.notEqual(repeated.status, 0);
  } finally {
    p.close();
    restored?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
