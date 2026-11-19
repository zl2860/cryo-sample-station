import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Camera,
  ScanLine,
  Flashlight,
  ImagePlus,
  X,
  LoaderCircle,
  Focus,
  LockKeyhole,
  SlidersHorizontal,
  ChevronDown,
} from "lucide-react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";
import { request } from "./store";
import { ScanGate } from "../shared/scan-gate.mjs";
import { TextRecognition } from "../shared/text-recognition.mjs";
import { CameraControls } from "../shared/camera-controls.mjs";
const hints = new Map([
  [
    DecodeHintType.POSSIBLE_FORMATS,
    [
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.QR_CODE,
      BarcodeFormat.DATA_MATRIX,
      BarcodeFormat.ITF,
      BarcodeFormat.CODABAR,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
    ],
  ],
]);
// 图片标签：长边 ≤1280、JPEG 0.8，解码后单张 ≤2 MB（与服务端附件上限一致）。
const LABEL_MAX_EDGE = 1280;
const LABEL_MAX_SOURCE = 30 * 1024 * 1024;
const LABEL_MAX_BYTES = 2 * 1024 * 1024;
function labelBytes(dataUrl) {
  const base64 = String(dataUrl).split(",")[1] || "";
  return Math.ceil((base64.length * 3) / 4);
}
async function compressLabelPhoto(photo) {
  if (!photo.type?.startsWith("image/"))
    throw new Error("请选择 JPG、PNG 或 WebP 图片，当前文件不是图片");
  if (photo.size > LABEL_MAX_SOURCE)
    throw new Error("图片超过 30 MB，请选择小一些的图片或先用相机拍摄");
  const url = URL.createObjectURL(photo);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => resolve(image);
      image.onerror = () =>
        reject(new Error("无法读取这张图片，请选择 JPG、PNG 或 WebP 图片"));
      image.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight)
      throw new Error("无法读取这张图片，请选择 JPG、PNG 或 WebP 图片");
    const ratio = Math.min(
      1,
      LABEL_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前浏览器无法压缩图片，请换用系统浏览器重试");
    // JPEG 没有透明通道：先铺白底，避免 PNG 透明区域变成黑色。
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    let dataUrl = "";
    for (const quality of [0.8, 0.68, 0.55]) {
      dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (labelBytes(dataUrl) <= LABEL_MAX_BYTES) break;
    }
    if (labelBytes(dataUrl) > LABEL_MAX_BYTES)
      throw new Error("图片压缩后仍然过大，请换一张更小的图片");
    return {
      dataUrl,
      width: canvas.width,
      height: canvas.height,
      bytes: labelBytes(dataUrl),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function signalSuccess(sound = true) {
  navigator.vibrate?.(65);
  if (sound)
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const oscillator = ctx.createOscillator(),
        gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.frequency.value = 1100;
      gain.gain.value = 0.06;
      oscillator.start();
      oscillator.stop(ctx.currentTime + 0.09);
      oscillator.onended = () => ctx.close();
    } catch {}
}
export default function Scanner({
  mode,
  disabled,
  onDetected,
  onRecognized,
  onLabelImage,
  ocr,
  onError,
  auto,
  contextKey,
}) {
  const video = useRef(null),
    stream = useRef(null),
    reader = useRef(null),
    canvas = useRef(document.createElement("canvas")),
    file = useRef(null),
    callbacks = useRef({}),
    textRecognition = useRef(new TextRecognition()),
    barcodeGate = useRef(new ScanGate()),
    textRunner = useRef(null);
  const cameraControls = useRef(null);
  callbacks.current = {
    onDetected,
    onRecognized,
    onLabelImage,
    onError,
    disabled,
    mode,
    auto,
    ocr,
    contextKey,
  };
  const [active, setActive] = useState(false),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [busyText, setBusyText] = useState(""),
    [more, setMore] = useState(false),
    [focus, setFocus] = useState({}),
    [error, setError] = useState(""),
    [textFeedback, setTextFeedback] = useState(null);
  useLayoutEffect(() => {
    textRecognition.current.setContext(
      !disabled && mode === "handwriting" && ocr
        ? `${contextKey}:${active}:${ready}`
        : null,
    );
    return () => textRecognition.current.setContext(null);
  }, [disabled, mode, ocr, contextKey, active, ready]);
  const getCanvas = (crop = true) => {
    const v = video.current,
      c = canvas.current;
    if (!v?.videoWidth) throw new Error("请先打开摄像头");
    const scale = Math.max(
        v.clientWidth / v.videoWidth,
        v.clientHeight / v.videoHeight,
      ),
      visibleW = v.clientWidth / scale,
      visibleH = v.clientHeight / scale;
    // Match the tall phone reticle and the wider desktop reticle exactly.
    const portrait = window.matchMedia("(max-width: 720px)").matches;
    const region = portrait
      ? { x: 0.12, y: 0.16, w: 0.76, h: 0.68 }
      : { x: 0.1, y: 0.28, w: 0.8, h: 0.44 };
    const sw = visibleW * (crop ? region.w : 1),
      sh = visibleH * (crop ? region.h : 1),
      sx = (v.videoWidth - visibleW) / 2 + (crop ? visibleW * region.x : 0),
      sy = (v.videoHeight - visibleH) / 2 + (crop ? visibleH * region.y : 0);
    const width = Math.round(Math.min(1280, sw)),
      height = Math.round((sh * width) / sw);
    if (c.width !== width) c.width = width;
    if (c.height !== height) c.height = height;
    c.getContext("2d", { willReadFrequently: true }).drawImage(
      v,
      sx,
      sy,
      sw,
      sh,
      0,
      0,
      width,
      height,
    );
    return c;
  };
  useEffect(() => {
    if (!active) return;
    let alive = true,
      frame,
      videoFrame,
      detector,
      wakeLock;
    const gate = new ScanGate();
    barcodeGate.current = gate;
    const run = async () => {
      try {
        if (!window.isSecureContext)
          throw new Error(
            "摄像头需要 HTTPS 地址，请使用安全连接；也可拍照上传或手动输入。",
          );
        if (!navigator.mediaDevices?.getUserMedia)
          throw new Error("当前浏览器不能打开摄像头，可拍照上传或手动输入。");
        const media = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        });
        if (!alive) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = media;
        video.current.srcObject = media;
        await video.current.play();
        if (!alive) return;
        const track = media.getVideoTracks()[0];
        cameraControls.current = new CameraControls(track, (value) => {
          if (alive) setFocus(value);
        });
        cameraControls.current.initialize();
        setReady(true);
        setError("");
        navigator.wakeLock
          ?.request("screen")
          .then((lock) => {
            if (alive) wakeLock = lock;
            else lock.release();
          })
          .catch(() => {});
        try {
          if ("BarcodeDetector" in window) {
            const supported =
              await window.BarcodeDetector.getSupportedFormats();
            const formats = [
              "code_128",
              "code_39",
              "ean_13",
              "ean_8",
              "qr_code",
              "data_matrix",
              "itf",
              "codabar",
              "upc_a",
              "upc_e",
            ].filter((f) => supported.includes(f));
            if (formats.length)
              detector = new window.BarcodeDetector({ formats });
          }
        } catch {
          detector = undefined;
        }
        reader.current = new BrowserMultiFormatReader(hints);
        const tick = async () => {
          if (!alive) return;
          const started = performance.now();
          if (
            !callbacks.current.disabled &&
            callbacks.current.mode === "barcode"
          ) {
            let code = "";
            const destination = callbacks.current.contextKey;
            try {
              const crop = getCanvas();
              if (detector)
                code = (await detector.detect(crop))[0]?.rawValue || "";
              else code = reader.current.decodeFromCanvas(crop).getText();
            } catch {}
            if (!alive) return;
            const decoded = performance.now();
            const valid =
              !callbacks.current.disabled &&
              callbacks.current.mode === "barcode" &&
              destination === callbacks.current.contextKey;
            const accepted = valid && gate.observe(code, decoded);
            if (accepted)
              callbacks.current.onDetected(code, {
                engine: detector ? "BarcodeDetector" : "ZXing",
                decodeMs: Math.round(decoded - started),
                stabilityMs: accepted.stabilityMs,
              });
          }
          // Budget the whole decode cycle, rather than adding a fixed wait
          // after every decode. Prefer a genuinely new camera frame.
          frame = setTimeout(
            () => {
              if (!alive) return;
              if (video.current?.requestVideoFrameCallback)
                videoFrame = video.current.requestVideoFrameCallback(tick);
              else tick();
            },
            Math.max(0, 60 - (performance.now() - started)),
          );
        };
        tick();
      } catch (e) {
        if (alive) {
          setError(
            e.name === "NotAllowedError"
              ? "摄像头权限未开启，请在浏览器中允许相机访问。"
              : e.name === "NotFoundError"
                ? "未找到摄像头，可上传照片或手动输入。"
                : e.message,
          );
          setActive(false);
        }
      }
    };
    run();
    return () => {
      alive = false;
      clearTimeout(frame);
      video.current?.cancelVideoFrameCallback?.(videoFrame);
      wakeLock?.release();
      cameraControls.current?.close();
      cameraControls.current = null;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
      setReady(false);
      setFocus({});
    };
  }, [active]);
  useEffect(() => {
    const stop = () => {
      if (document.hidden) setActive(false);
    };
    document.addEventListener("visibilitychange", stop);
    return () => document.removeEventListener("visibilitychange", stop);
  }, []);
  const captureBlob = () =>
    new Promise((resolve, reject) => {
      try {
        getCanvas().toBlob(resolve, "image/jpeg", 0.9);
      } catch (error) {
        error.captureError = true;
        reject(error);
      }
    });
  const recognize = async (capture, force = false) => {
    if (callbacks.current.disabled || textRecognition.current.task) return;
    if (!callbacks.current.ocr) {
      const text = "文字识别未连接，请在工作设置中连接团队";
      setTextFeedback({ text, error: true });
      if (force) callbacks.current.onError(text);
      return;
    }
    setBusy(true);
    setTextFeedback({ text: "正在识别文字…", busy: true });
    try {
      const result = await textRecognition.current.read(
        capture,
        (blob, signal) =>
          request("/api/ocr", {
            method: "POST",
            headers: { "Content-Type": blob.type || "image/jpeg" },
            body: blob,
            signal,
          }),
        { force },
      );
      if (result.status === "recognized") {
        setTextFeedback({ text: "已识别，请核对编号" });
        callbacks.current.onRecognized(result.lines);
      } else if (result.status === "empty") {
        setTextFeedback({ text: "未读到文字，请对准框内并保持清晰" });
      } else if (result.status === "held") {
        setTextFeedback({ text: "同一编号，请换下一管；重拍可点拍摄识别" });
      } else {
        setTextFeedback(null);
      }
    } catch (e) {
      const retry = active && ready ? "，稍后自动重试" : "，请重拍或检查网络";
      const text = e.captureError
        ? e.message
        : e.name === "AbortError" || e.name === "TimeoutError"
          ? `识别连接超时${retry}`
          : e.status
            ? e.message
            : `文字识别连接失败${retry}`;
      setTextFeedback({ text, error: true });
      if (force) callbacks.current.onError(text);
      return "error";
    } finally {
      setBusy(false);
    }
  };
  textRunner.current = () => recognize(captureBlob);
  useEffect(() => {
    if (!active || !ready || disabled || mode !== "handwriting" || !ocr) return;
    let alive = true,
      timer;
    const tick = async () => {
      const started = performance.now();
      const result = await textRunner.current();
      if (alive)
        timer = setTimeout(
          tick,
          result === "error"
            ? 3000
            : Math.max(80, 500 - (performance.now() - started)),
        );
    };
    timer = setTimeout(tick, 60);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [active, ready, disabled, mode, ocr, contextKey]);
  const uploaded = async (e) => {
    const input = e.target,
      photo = input.files?.[0];
    input.value = "";
    if (!photo) return;
    if (mode === "handwriting") {
      if (textRecognition.current.task) {
        onError("上一张照片仍在处理，请稍后重新选择");
        return;
      }
      const readPhoto = async () => {
        try {
          const bitmap = await createImageBitmap(photo);
          const c = document.createElement("canvas");
          const ratio = Math.min(
            1,
            1800 / Math.max(bitmap.width, bitmap.height),
          );
          c.width = Math.round(bitmap.width * ratio);
          c.height = Math.round(bitmap.height * ratio);
          c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
          bitmap.close();
          return c;
        } catch {
          throw Object.assign(
            new Error("无法读取照片，请重新拍摄或选择 JPG / PNG 图片"),
            { captureError: true },
          );
        }
      };
      await recognize(async () => {
        const c = await readPhoto();
        return new Promise((resolve) => c.toBlob(resolve, "image/jpeg", 0.92));
      }, true);
      return;
    }
    // 条码/语音等模式的「上传标签图片」：直接把这张图作为本管标签，不做 OCR。
    if (disabled) return;
    setBusyText("正在压缩图片…");
    setBusy(true);
    try {
      const image = await compressLabelPhoto(photo);
      callbacks.current.onLabelImage?.(image);
    } catch (err) {
      callbacks.current.onError?.(
        err.message || "图片处理失败，请重新选择图片",
      );
    } finally {
      setBusy(false);
      setBusyText("");
    }
  };
  const captureNow = async () => {
    if (mode === "handwriting") return recognize(captureBlob, true);
    if (!ready || disabled || busy) return;
    setBusy(true);
    try {
      const code = new BrowserMultiFormatReader(hints)
        .decodeFromCanvas(getCanvas())
        .getText();
      const now = performance.now();
      barcodeGate.current.observe(code, now);
      barcodeGate.current.observe(code, now);
      callbacks.current.onDetected(code);
    } catch {
      onError("未读到完整条码，请保持清晰后重拍");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className={`camera ${active ? "is-active" : ""}`}>
        <video ref={video} playsInline muted aria-label="摄像头预览" />
        <div className="camera-tag">
          <span className={ready ? "live-dot" : ""} />
          {ready ? "摄像头已开启" : "相机待机"}
        </div>
        {!active && (
          <div className="camera-idle">
            <div className="camera-symbol">
              <ScanLine size={30} />
            </div>
            <h3>将标签对准取景框</h3>
            <p>
              {error ||
                (mode === "handwriting"
                  ? "对准框内编号，识别后核对再确认"
                  : "条码自动识别；标签是图片时，上传图片直接作为本管标签")}
            </p>
            <button
              className="camera-start primary"
              onClick={() => setActive(true)}
              disabled={disabled}
            >
              <Camera size={17} />
              开启相机
            </button>
          </div>
        )}
        <div className="scan-reticle">
          <i />
          <i />
          <i />
          <i />
        </div>
        {active && (
          <div className="camera-bottom">
            <span>保持标签完整入框，避免反光</span>
            <button
              className="icon-btn on-dark"
              aria-label="关闭摄像头"
              onClick={() => setActive(false)}
            >
              <X size={18} />
            </button>
          </div>
        )}
        {mode === "handwriting" && (active || textFeedback) && (
          <div
            className={`text-feedback ${textFeedback?.error || !ocr ? "has-error" : ""}`}
            role="status"
          >
            {textFeedback?.busy && ocr && (
              <LoaderCircle size={14} className="spin" />
            )}
            {!ocr
              ? "文字识别未连接，请在工作设置中连接团队"
              : disabled
                ? "识别已暂停"
                : textFeedback?.text || "将单个编号放在框内，自动识别"}
          </div>
        )}
        {busy && mode !== "handwriting" && (!active || mode === "barcode") && (
          <div className="camera-processing" role="status">
            <LoaderCircle className="spin" />
            {busyText || "正在识别标签…"}
          </div>
        )}
      </div>
      <div className={`camera-tools ${active ? "is-live" : "is-idle"}`}>
        {active && (
          <button
            className="capture primary"
            onClick={() => captureNow()}
            disabled={
              disabled ||
              busy ||
              !ready ||
              (ready && mode === "handwriting" && !ocr)
            }
          >
            {busy ? (
              <LoaderCircle size={19} className="spin" />
            ) : (
              <Camera size={19} />
            )}
            <span>{busy ? "识别中…" : "拍摄识别"}</span>
          </button>
        )}
        <button
          className="upload secondary"
          onClick={() => {
            setActive(false);
            file.current.click();
          }}
          disabled={disabled || busy}
        >
          <ImagePlus size={18} />
          {mode === "handwriting" ? "上传图片识别" : "上传标签图片"}
        </button>
      </div>
      <p className="camera-hint">
        {mode === "handwriting"
          ? "「拍摄识别」识别编号，核对后确认入格"
          : auto
            ? "连续扫码自动入格；图片标签用「上传标签图片」"
            : "扫码后确认入格；图片标签用「上传标签图片」"}
      </p>
      <div className="device-more">
        <button
          className="device-toggle"
          aria-expanded={more}
          onClick={() => setMore((open) => !open)}
        >
          <SlidersHorizontal size={16} />
          补光与对焦
          {focus.torch && <span className="device-badge">补光已开</span>}
          {focus.locked && <span className="device-badge">已锁焦</span>}
          <ChevronDown
            size={16}
            className={`device-toggle-chevron ${more ? "is-open" : ""}`}
          />
        </button>
        {more && (
          <div className="device-panel">
            <div className="device-row">
              <button
                className={`device-button ${focus.torch ? "is-on" : ""}`}
                aria-label="补光灯"
                title={focus.canTorch ? "切换补光灯" : "设备不支持补光灯"}
                disabled={!focus.canTorch || !ready || focus.busy}
                onClick={() => cameraControls.current?.toggleTorch()}
              >
                <Flashlight size={16} />
                {focus.torch ? "关闭补光" : "开启补光"}
              </button>
              <span className="microcopy">
                {focus.canTorch ? "暗处可开启补光" : "当前设备不支持补光"}
              </span>
            </div>
            <div className={`device-row ${focus.locked ? "is-on" : ""}`}>
              <button
                className="device-button"
                disabled={
                  !ready || focus.busy || (!focus.canLock && !focus.manual)
                }
                aria-pressed={!!focus.locked}
                onClick={() =>
                  focus.manual
                    ? cameraControls.current?.unlock()
                    : cameraControls.current?.lock()
                }
              >
                {focus.busy ? (
                  <LoaderCircle size={16} className="spin" />
                ) : focus.locked ? (
                  <LockKeyhole size={16} />
                ) : (
                  <Focus size={16} />
                )}
                {focus.manual ? "恢复自动对焦" : "锁定焦点"}
              </button>
              <span className="microcopy" role="status">
                {error ||
                  focus.error ||
                  (!ready
                    ? "开启相机后可锁焦"
                    : focus.locked
                      ? "焦点已锁定，保持同一距离过管"
                      : focus.canLock
                        ? "标签清晰后锁焦，减少反复对焦"
                        : "当前设备未开放锁焦")}
              </span>
            </div>
          </div>
        )}
      </div>
      <input
        ref={file}
        type="file"
        accept="image/*"
        onChange={uploaded}
        hidden
      />
    </>
  );
}
