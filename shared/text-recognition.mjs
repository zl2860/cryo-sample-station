// Keep one OCR request in flight and discard results when the destination
// changes (another slot/box, a dialog, stopped camera, or another scan mode).
export class TextRecognition {
  context = null;
  generation = 0;
  task = null;
  lastCode = "";
  emptyReads = 0;

  setContext(context) {
    if (this.context === context) return;
    this.context = context;
    this.generation++;
    this.task?.controller.abort();
  }

  async read(capture, recognize, { force = false } = {}) {
    if (!this.context || this.task) return { status: "skipped" };
    const task = {
      generation: this.generation,
      controller: new AbortController(),
    };
    this.task = task;
    const stale = () => task.generation !== this.generation;
    try {
      const blob = await capture();
      if (stale()) return { status: "stale" };
      if (!blob) throw new Error("未取得清晰画面，请重新拍摄");
      const result = await recognize(blob, task.controller.signal);
      if (stale()) return { status: "stale" };
      const lines = (result.lines || [])
        .filter((line) => typeof line.text === "string" && line.text.trim())
        .map((line) => ({ ...line, text: line.text.trim() }));
      if (!lines.length) {
        if (++this.emptyReads >= 2) this.lastCode = "";
        return { status: "empty" };
      }
      this.emptyReads = 0;
      if (!force && lines[0].text === this.lastCode) return { status: "held" };
      this.lastCode = lines[0].text;
      return { status: "recognized", lines };
    } catch (error) {
      if (stale()) return { status: "stale" };
      throw error;
    } finally {
      if (this.task === task) this.task = null;
    }
  }
}
