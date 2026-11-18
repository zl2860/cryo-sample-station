// Focus and torch changes share one queue. Applying a new constraint set must
// retain the previous controls, otherwise switching the lamp can unlock focus.
export class CameraControls {
  constructor(track, onChange = () => {}) {
    this.track = track;
    this.onChange = onChange;
    this.queue = Promise.resolve();
    this.closed = false;
    this.busy = false;
    this.lockedDistance = null;
    this.error = "";
  }
  snapshot() {
    const caps = this.track.getCapabilities?.() || {};
    const settings = this.track.getSettings?.() || {};
    const range = caps.focusDistance;
    const distance = settings.focusDistance;
    const readable =
      Number.isFinite(distance) &&
      range &&
      distance >= range.min &&
      distance <= range.max;
    const tolerance = Math.max(0.0001, (range?.step || 0) / 2);
    return {
      canLock: !!(
        caps.focusMode?.includes("manual") &&
        caps.focusMode.includes("continuous") &&
        readable
      ),
      locked:
        settings.focusMode === "manual" &&
        this.lockedDistance !== null &&
        Number.isFinite(distance) &&
        Math.abs(distance - this.lockedDistance) <= tolerance,
      manual: settings.focusMode === "manual",
      continuous: settings.focusMode === "continuous",
      canTorch: !!caps.torch,
      torch: settings.torch === true,
      busy: this.busy,
      error: this.error,
    };
  }
  emit() {
    if (!this.closed) this.onChange(this.snapshot());
  }
  run(action) {
    const task = this.queue.then(async () => {
      if (this.closed) return;
      this.busy = true;
      this.error = "";
      this.emit();
      try {
        await action();
      } catch (error) {
        this.error = error.message;
      } finally {
        this.busy = false;
        this.emit();
      }
    });
    this.queue = task.catch(() => {});
    return task;
  }
  async apply(values) {
    if (this.closed) return;
    const constraints = { ...(this.track.getConstraints?.() || {}) };
    const keys = Object.keys(values);
    for (const key of keys) delete constraints[key];
    const advanced = (constraints.advanced || [])
      .map((entry) =>
        Object.fromEntries(
          Object.entries(entry).filter(([key]) => !keys.includes(key)),
        ),
      )
      .filter((entry) => Object.keys(entry).length);
    await this.track.applyConstraints({
      ...constraints,
      advanced: [...advanced, values],
    });
  }
  initialize() {
    return this.run(async () => {
      const modes = this.track.getCapabilities?.().focusMode || [];
      if (modes.includes("continuous") && !this.snapshot().continuous)
        await this.apply({ focusMode: "continuous" });
    });
  }
  lock() {
    return this.run(async () => {
      if (!this.snapshot().canLock)
        throw new Error("此设备未开放焦点锁定，请固定手机与标签的距离。");
      const distance = this.track.getSettings().focusDistance;
      try {
        await this.apply({ focusMode: "manual", focusDistance: distance });
        if (this.closed) return;
        this.lockedDistance = distance;
        if (!this.snapshot().locked) throw new Error("焦点锁定未生效");
      } catch {
        this.lockedDistance = null;
        await this.apply({ focusMode: "continuous" }).catch(() => {});
        throw new Error("未能锁定焦点，请保持固定距离，或重开相机后重试。");
      }
    });
  }
  unlock() {
    return this.run(async () => {
      await this.apply({ focusMode: "continuous" });
      if (this.closed) return;
      if (!this.snapshot().continuous)
        throw new Error("未能恢复自动对焦，请重开相机。");
      this.lockedDistance = null;
    });
  }
  toggleTorch() {
    return this.run(async () => {
      const next = !this.snapshot().torch;
      await this.apply({ torch: next });
      if (!this.closed && this.snapshot().torch !== next)
        throw new Error("此设备未能切换补光灯。");
    });
  }
  close() {
    this.closed = true;
    this.onChange = () => {};
  }
}
