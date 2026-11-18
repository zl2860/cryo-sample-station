// Each confirmation commits one small journal entry. The shared inventory is
// checkpointed separately; publishing a new slot must wait for transaction.done.
export function upgradeLocalSession(db) {
  if (!db.objectStoreNames.contains("app")) db.createObjectStore("app");
  if (!db.objectStoreNames.contains("outbox")) {
    const store = db.createObjectStore("outbox", { autoIncrement: true });
    store.createIndex("id", "id", { unique: true });
  }
}
async function committed(tx, action) {
  try {
    const result = await action();
    await tx.done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* May already have aborted. */
    }
    await tx.done.catch(() => {});
    throw error;
  }
}

export async function readLocalSession(db, initial) {
  const tx = db.transaction(["app", "outbox"], "readwrite");
  return committed(tx, async () => {
    const app = tx.objectStore("app"),
      journal = tx.objectStore("outbox");
    const saved = await app.get("session");
    const disk = saved || initial;
    // Migrate the existing queue atomically, preserving its original order and
    // operation IDs. A failed upgrade leaves the old session recoverable.
    for (const op of disk.outbox || []) {
      if ((await journal.index("id").getKey(op.id)) === undefined)
        await journal.add(op);
    }
    if (!saved || disk.outbox?.length)
      await app.put({ ...disk, outbox: [] }, "session");
    const outbox = await journal.getAll();
    return { ...disk, outbox };
  });
}

export async function appendLocalOperation(db, op) {
  const tx = db.transaction("outbox", "readwrite");
  return committed(tx, () => tx.store.add(op));
}

export async function checkpointLocalSession(db, disk, acknowledged = []) {
  const tx = db.transaction(["app", "outbox"], "readwrite");
  return committed(tx, async () => {
    await tx.objectStore("app").put({ ...disk, outbox: [] }, "session");
    const journal = tx.objectStore("outbox");
    for (const id of acknowledged) {
      const key = await journal.index("id").getKey(id);
      if (key !== undefined) await journal.delete(key);
    }
  });
}

export async function replaceLocalOperation(db, op) {
  const tx = db.transaction("outbox", "readwrite");
  return committed(tx, async () => {
    const key = await tx.store.index("id").getKey(op.id);
    if (key === undefined) {
      throw new Error("待同步记录已改变，请刷新后重试");
    }
    await tx.store.put(op, key);
  });
}
