const digits = {
  零: "0",
  〇: "0",
  一: "1",
  幺: "1",
  二: "2",
  两: "2",
  三: "3",
  四: "4",
  五: "5",
  六: "6",
  七: "7",
  八: "8",
  九: "9",
};
const englishDigits = {
  zero: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
};

export function spokenCode(transcript) {
  const code = String(transcript)
    .normalize("NFKC")
    .replace(/下划线/g, "_")
    .replace(/短横线|横杠|连字符|减号/g, "-")
    .replace(/斜杠/g, "/")
    .replace(
      /\b(zero|one|two|three|four|five|six|seven|eight|nine)\b/gi,
      (s) => englishDigits[s.toLowerCase()],
    )
    .replace(/[零〇一幺二两三四五六七八九]/g, (s) => digits[s])
    .replace(/[，,。!！?？；;]/g, "")
    .replace(/\s+/g, "")
    .toUpperCase();
  return {
    code,
    warning:
      code && !/^[A-Z0-9._/\-]+$/.test(code)
        ? "有未识别的读法，请重录或编辑；数字请逐位读。"
        : "",
  };
}

const errorText = {
  "not-allowed": "未获语音权限，请在 Safari 允许麦克风与语音识别后重试。",
  "service-not-allowed": "语音服务不可用，请检查 iPhone 的 Siri 与听写设置。",
  "audio-capture": "未找到可用麦克风，请检查麦克风权限或耳机连接。",
  network: "语音服务连接失败，请检查网络后重录。",
  "no-speech": "没有听清，请点重录，再读一遍编号。",
  "language-not-supported": "当前语音语言不可用，请切换语言后重试。",
};

// Only this session's results may update a draft. Saving is always explicit.
export class VoiceInput {
  constructor({
    createRecognition,
    onChange,
    lang = "zh-CN",
    schedule = setTimeout,
    cancel = clearTimeout,
  }) {
    this.createRecognition = createRecognition;
    this.onChange = onChange;
    this.lang = lang;
    // Browser timers must not be invoked with the VoiceInput instance as `this`.
    this.schedule = (callback, delay) => schedule(callback, delay);
    this.cancel = (id) => cancel(id);
    this.recovery = null;
    this.draining = null;
    this.watchdog = null;
    this.startup = null;
    this.audioStarted = false;
    this.freshAt = 0;
    this.staleCode = "";
    this.restarts = 0;
    this.generation = 0;
    this.engine = null;
    this.state = {
      phase: "idle",
      code: "",
      raw: "",
      warning: "",
      final: false,
      error: "",
      micActive: false,
    };
    this.accepting = false;
    this.cursor = 0;
    this.seen = 0;
    this.tailFinal = true;
  }
  emit(patch) {
    this.state = { ...this.state, ...patch };
    this.onChange({ ...this.state });
  }
  disconnect() {
    this.cancel(this.recovery);
    this.recovery = null;
    this.cancel(this.watchdog);
    this.watchdog = null;
    this.generation++;
    const engine = this.engine;
    this.engine = null;
    this.accepting = false;
    this.state.micActive = false;
    if (engine) {
      engine.onresult = engine.onerror = engine.onstart = null;
      engine.onaudiostart = engine.onaudioend = null;
      // iOS releases the microphone asynchronously. Starting a second engine
      // before `end` can leave it apparently listening but producing no results.
      let finish;
      const drained = new Promise((resolve) => {
        finish = resolve;
      });
      const pending = { promise: drained, timer: null };
      this.draining = pending;
      const released = () => {
        this.cancel(pending.timer);
        engine.onend = null;
        if (this.draining === pending) this.draining = null;
        finish();
      };
      engine.onend = released;
      // Some engines omit `end` after abort. Bound the wait without allowing
      // a late callback from the old recognizer to affect the current tube.
      pending.timer = this.schedule(released, 600);
      try {
        engine.abort();
      } catch {
        released();
      }
    }
  }
  start(recovering = false, immediate = false) {
    if (!recovering) this.restarts = 0;
    this.disconnect();
    this.emit({
      phase: "starting",
      code: "",
      raw: "",
      final: false,
      warning: "",
      error: "",
    });
    const generation = this.generation;
    const begin = () => {
      if (generation !== this.generation) return;
      try {
        const engine = this.createRecognition();
        this.engine = engine;
        this.accepting = true;
        let captureEnded = false;
        this.cursor = this.seen = 0;
        this.tailFinal = true;
        this.audioStarted = false;
        this.freshAt = Date.now();
        this.staleCode = this.lastFinalCode || "";
        engine.lang = this.lang;
        engine.continuous = true;
        engine.interimResults = true;
        engine.maxAlternatives = 1;
        engine.onstart = () => {
          if (
            generation === this.generation &&
            !this.state.micActive &&
            !this.state.code
          )
            this.emit({ phase: "starting" });
        };
        engine.onaudiostart = () => {
          if (generation === this.generation) {
            captureEnded = false;
            this.audioStarted = true;
            this.cancel(this.startup);
            this.startup = null;
            this.emit({
              phase: this.state.code ? "ready" : "listening",
              micActive: true,
            });
          }
        };
        engine.onaudioend = () => {
          if (generation !== this.generation) return;
          captureEnded = true;
          this.emit({ micActive: false });
        };
        engine.onresult = (event) => {
          if (generation !== this.generation) return;
          this.seen = event.results.length;
          this.tailFinal = Array.from(event.results).every(
            (result) => result.isFinal,
          );
          if (!this.accepting) return;
          // iOS can replay the previous session's final result right after a
          // fresh start (before audio capture begins). Never let that stale
          // reading pass as the new tube.
          const replay = Array.from(event.results);
          if (
            !this.audioStarted &&
            replay.length === 1 &&
            replay[0].isFinal &&
            this.staleCode &&
            spokenCode(replay[0][0].transcript).code === this.staleCode &&
            Date.now() - this.freshAt < 1200
          ) {
            this.seen = 0;
            return;
          }
          // Some engines restart the result list for a new utterance instead of
          // appending. After "重录/继续" we cleared `code`, so a result list that
          // is not longer than the cursor means the engine started over; read it
          // from the beginning instead of waiting for indices that never arrive.
          if (this.seen <= this.cursor) this.cursor = 0;
          if (this.seen <= this.cursor) return;
          this.cancel(this.watchdog);
          this.watchdog = null;
          this.cancel(this.startup);
          this.startup = null;
          this.restarts = 0;
          const results = Array.from(event.results).slice(this.cursor);
          const raw = results.map((result) => result[0].transcript).join(" ");
          const final = results.every((result) => result.isFinal);
          this.emit({
            ...spokenCode(raw),
            raw,
            final,
            phase: final ? "ready" : "listening",
            error: "",
            micActive: !captureEnded,
          });
          // Keep the microphone warm, but don't overwrite a complete tube number.
          if (final && this.state.code) {
            this.lastFinalCode = this.state.code;
            this.accepting = false;
          }
        };
        engine.onerror = (event) => {
          if (generation !== this.generation) return;
          this.cancel(this.startup);
          this.startup = null;
          if (event.error === "no-speech" && this.recover()) return;
          this.disconnect();
          this.emit({
            phase: this.state.code ? "ready" : "error",
            error: errorText[event.error] || "语音识别已中断，请点重录继续。",
          });
        };
        engine.onend = () => {
          if (generation !== this.generation) return;
          this.cancel(this.startup);
          this.startup = null;
          // Already released; don't abort and wait for a second `end`.
          engine.onresult =
            engine.onerror =
            engine.onend =
            engine.onstart =
              null;
          engine.onaudiostart = engine.onaudioend = null;
          this.engine = null;
          if (this.recover()) return;
          this.disconnect();
          this.emit({
            phase: this.state.code ? "ready" : "paused",
            error: this.state.code ? "" : "收音已暂停，请点继续收音。",
          });
        };
        engine.start();
        // iOS can refuse or silently fail to begin a new recognition session
        // outside a user gesture. Never leave the UI "listening" with a dead
        // microphone: ask the operator to tap "继续收音" instead.
        this.cancel(this.startup);
        this.startup = this.schedule(() => {
          this.startup = null;
          if (
            generation === this.generation &&
            !this.state.micActive &&
            !this.state.code
          ) {
            this.disconnect();
            this.emit({
              phase: "paused",
              error: "未开始收音，请点「继续收音」再启动一次麦克风。",
            });
          }
        }, 2500);
        // A few engines never emit `audiostart`; stop treating results as
        // possible stale replays after a short grace period.
        this.schedule(() => {
          this.audioStarted = true;
        }, 900);
      } catch {
        this.disconnect();
        this.emit({
          phase: "error",
          error:
            "未能启动语音，请点重录；iPhone 请使用 Safari 并开启 Siri 与听写。",
        });
      }
    };
    // A user tap must call `engine.start()` while the tap still counts as a
    // user gesture on iOS; waiting for the previous engine to finish can lose
    // that activation and Safari then refuses to listen.
    if (!immediate && this.draining) this.draining.promise.then(begin);
    else begin();
  }
  recover() {
    // Safari may end a continuous session on silence. Retry only an empty,
    // active slot, at most twice without speech. Never retry permission/network
    // failures, or discard a draft the operator has not confirmed.
    if (!this.accepting || this.state.code || this.restarts >= 2) return false;
    this.disconnect();
    this.restarts++;
    this.emit({ phase: "starting", error: "" });
    const generation = this.generation;
    this.recovery = this.schedule(() => {
      if (generation === this.generation) this.start(true);
    }, 100);
    return true;
  }
  freeze() {
    this.accepting = false;
    // An interim result can be revised at the same index. A new engine prevents
    // that late revision from being mistaken for the next tube.
    if (!this.state.final) this.disconnect();
    this.emit({ phase: "ready" });
    return this.state.code;
  }
  advance() {
    this.restarts = 0;
    if (
      this.engine &&
      this.state.micActive &&
      this.state.final &&
      this.tailFinal
    ) {
      this.cursor = this.seen;
      this.accepting = true;
      this.emit({
        phase: "listening",
        code: "",
        raw: "",
        final: false,
        warning: "",
        error: "",
      });
      // Reusing a live engine is fast on iOS, but some engines silently stop
      // producing results after a final utterance. If nothing arrives shortly,
      // fall back to a fresh recognition session instead of looking stuck.
      this.cancel(this.watchdog);
      this.watchdog = this.schedule(() => {
        this.watchdog = null;
        if (
          this.accepting &&
          this.state.micActive &&
          this.seen <= this.cursor &&
          !this.state.code
        )
          this.start();
      }, 1200);
    } else this.start();
  }
  retry() {
    // "重录"/"继续收音" are explicit taps: start a fresh session synchronously
    // so iOS still sees the user gesture.
    this.start(false, true);
  }
  next() {
    // Prepare a new tube without starting the microphone. Used on iOS after a
    // confirmed tube so the next session is only created inside a user tap.
    this.disconnect();
    this.emit({
      phase: "paused",
      code: "",
      raw: "",
      final: false,
      warning: "",
      error: "",
    });
  }
  edit(code) {
    this.disconnect();
    this.emit({
      phase: "ready",
      code,
      raw: "",
      final: true,
      warning: "",
      error: "",
    });
  }
  pause() {
    this.disconnect();
    this.emit({ phase: this.state.code ? "ready" : "paused" });
  }
  reset() {
    this.lastFinalCode = "";
    this.disconnect();
    this.emit({
      phase: "idle",
      code: "",
      raw: "",
      final: false,
      warning: "",
      error: "",
    });
  }
  destroy() {
    this.disconnect();
    this.onChange = () => {};
  }
}
