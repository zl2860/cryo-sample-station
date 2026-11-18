// A successful read must agree on two consecutive frames. A stationary label
// stays latched until it has been absent for 800ms, independent of save time.
export class ScanGate {
  constructor() {
    this.candidate = "";
    this.count = 0;
    this.since = 0;
    this.latched = "";
    this.lastSeen = 0;
  }
  observe(code, now) {
    if (!code) {
      this.candidate = "";
      this.count = 0;
      if (now - this.lastSeen >= 800) this.latched = "";
      return null;
    }
    if (code === this.latched) {
      this.lastSeen = now;
      this.candidate = "";
      this.count = 0;
      return null;
    }
    if (code === this.candidate) this.count++;
    else {
      this.candidate = code;
      this.count = 1;
      this.since = now;
    }
    if (this.count < 2) return null;
    this.latched = code;
    this.lastSeen = now;
    return { code, stabilityMs: Math.round(now - this.since) };
  }
}
