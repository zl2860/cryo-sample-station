import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Barcode,
  Box,
  ChartNoAxesCombined,
  Cuboid,
  ImagePlus,
  LayoutGrid,
  Mic,
  PencilLine,
  ScanLine,
  Settings2,
  Tag,
  Undo2,
} from "lucide-react";
import "./tour.css";

/* 5 步导航教程，文案与步骤定义见 docs/IOS-SWIFTUI-ADAPTATION.md §0。
   弹层只负责展示与前后切换；记住「已看过」由 App 写入 localStorage。 */

function ArtTop() {
  return (
    <div className="tour-art" aria-hidden="true">
      <div className="ta-nav">
        <span className="ta-icon">
          <Box size={13} aria-hidden="true" />
        </span>
        <span className="ta-nav-title">血清-20261117-01</span>
        <span className="ta-nav-progress">11 / 81 管</span>
        <span className="ta-nav-sync">
          <i aria-hidden="true" />
          已同步
        </span>
      </div>
      <p className="ta-note">盒名 · 进度 · 同步状态</p>
    </div>
  );
}

function ArtCamera() {
  return (
    <div className="tour-art" aria-hidden="true">
      <div className="ta-seg">
        <span className="on">
          <Barcode size={11} aria-hidden="true" />
          条码
        </span>
        <span>
          <PencilLine size={11} aria-hidden="true" />
          文字
        </span>
        <span>
          <Mic size={11} aria-hidden="true" />
          语音
        </span>
      </div>
      <div className="ta-camera">
        <span className="ta-frame" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>
        <span className="ta-camera-label">条码 / 二维码</span>
      </div>
      <div className="ta-camera-tools">
        <span className="ta-btn-primary">
          <ScanLine size={11} aria-hidden="true" />
          拍摄识别
        </span>
        <span className="ta-btn">
          <ImagePlus size={11} aria-hidden="true" />
          上传标签图片
        </span>
      </div>
    </div>
  );
}

function ArtMap() {
  const cells = Array.from({ length: 25 }, (_, index) => {
    if (index === 7) return "is-current";
    if (index === 8) return "is-next";
    if ([0, 1, 2, 5, 6, 10, 12, 16, 20].includes(index)) return "is-filled";
    if (index === 3) return "is-blank";
    if (index === 21) return "is-photo";
    return "";
  });
  return (
    <div className="tour-art" aria-hidden="true">
      <div className="ta-map" aria-hidden="true">
        {cells.map((cls, index) => (
          <span key={index} className={`ta-cell ${cls}`} />
        ))}
      </div>
      <div className="ta-legend" aria-hidden="true">
        <span>
          <i className="is-current" />
          当前
        </span>
        <span>
          <i className="is-filled" />
          已录入
        </span>
        <span>
          <i className="is-next" />
          待录
        </span>
      </div>
    </div>
  );
}

function ArtNav({ hasWarehouse }) {
  const items = [
    [ScanLine, "录入", true],
    [LayoutGrid, "样本盒", false],
    [ChartNoAxesCombined, "统计", false],
    [Settings2, "设置", false],
  ];
  if (hasWarehouse) items.push([Cuboid, "仓库", false]);
  return (
    <div className="tour-art" aria-hidden="true">
      <div className="ta-tabbar">
        {items.map(([Icon, label, active]) => (
          <span key={label} className={active ? "is-active" : ""}>
            <Icon size={20} aria-hidden="true" />
            {label}
          </span>
        ))}
      </div>
      <p className="ta-note">
        {hasWarehouse
          ? "录完一盒可直接去「仓库」安放"
          : "录入、样本盒、统计、设置"}
      </p>
    </div>
  );
}

function ArtBar() {
  return (
    <div className="tour-art" aria-hidden="true">
      <div className="ta-toolbar">
        <span>
          <Tag size={12} aria-hidden="true" />
          空标签
        </span>
        <span>
          <Undo2 size={12} aria-hidden="true" />
          撤销上一管
        </span>
        <span className="ta-text">
          <PencilLine size={12} aria-hidden="true" />
          手动输入
        </span>
      </div>
      <p className="ta-note">常驻在底部导航上方</p>
    </div>
  );
}

export default function Tour({ hasWarehouse = false, onFinish, onSkip }) {
  const [index, setIndex] = useState(0);
  const sheet = useRef(null);
  const touchX = useRef(null);
  const steps = [
    {
      title: "顶部：当前盒与同步",
      text: "当前样本盒名称、盒内进度和同步状态都在顶部；点盒名可以换盒。",
      art: <ArtTop />,
    },
    {
      title: "取景区与上传标签图片",
      text: "条码自动入格；「文字」识别手写编号；「语音」逐位读；标签本身是图片时点「上传标签图片」。",
      art: <ArtCamera />,
    },
    {
      title: "盒图：当前格高亮",
      text: "盒图就在取景区下方，当前格蓝色高亮、已录格点亮；点任意格可查看或更正那一管。",
      art: <ArtMap />,
    },
    {
      title: hasWarehouse ? "底部导航：5 个入口" : "底部导航：4 个入口",
      text: hasWarehouse
        ? "录入、样本盒、统计、设置，团队云模式多一个「仓库」，录完可直接去安放。"
        : "录入、样本盒、统计、设置四个入口，随时切换页面而不丢失当前盒。",
      art: <ArtNav hasWarehouse={hasWarehouse} />,
    },
    {
      title: "底部操作条：常用动作常驻",
      text: "空标签、撤销上一管、手动输入固定在导航上方，滚动到任何位置都能点。",
      art: <ArtBar />,
    },
  ];
  const last = index === steps.length - 1;

  useEffect(() => {
    const previous = document.activeElement;
    sheet.current?.focus();
    const onKey = (event) => {
      // 按设计 Escape 不关闭教程：防误触，必须点「跳过」或完成。
      if (event.key !== "Tab") return;
      const nodes = [
        ...sheet.current.querySelectorAll(
          'button:not(:disabled),[href],input:not(:disabled),select,textarea,[tabindex="0"]',
        ),
      ].filter((node) => node !== sheet.current);
      if (!nodes.length) return;
      if (
        event.shiftKey &&
        (document.activeElement === nodes[0] ||
          document.activeElement === sheet.current)
      ) {
        event.preventDefault();
        nodes.at(-1).focus();
      } else if (!event.shiftKey && document.activeElement === nodes.at(-1)) {
        event.preventDefault();
        nodes[0].focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const bodyOverflow = document.body.style.overflow;
    const rootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = rootOverflow;
      if (previous && previous.focus) previous.focus();
    };
  }, []);

  const go = (next) => setIndex(Math.max(0, Math.min(steps.length - 1, next)));
  const step = steps[index];
  return (
    <div className="tour-backdrop">
      <section
        className="tour-sheet"
        ref={sheet}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby={`tour-step-text`}
        onTouchStart={(event) => {
          touchX.current = event.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(event) => {
          if (touchX.current === null) return;
          const delta =
            (event.changedTouches[0]?.clientX ?? 0) - touchX.current;
          touchX.current = null;
          if (Math.abs(delta) < 40) return;
          if (delta < 0 && !last) go(index + 1);
          if (delta > 0) go(index - 1);
        }}
      >
        <div className="tour-head">
          <h2 id="tour-title">导航教程</h2>
          <span className="tour-count">
            第 {index + 1} / {steps.length} 步
          </span>
        </div>
        <div className="tour-body">
          {step.art}
          <h3>{step.title}</h3>
          <p id="tour-step-text">{step.text}</p>
        </div>
        <div className="tour-dots" aria-label="教程步骤">
          {steps.map((s, i) => (
            <button
              key={s.title}
              className={i === index ? "is-active" : ""}
              aria-label={`第 ${i + 1} 步：${s.title}`}
              aria-current={i === index ? "step" : undefined}
              onClick={() => go(i)}
            />
          ))}
        </div>
        <div className="tour-footer">
          <button className="tour-skip" onClick={onSkip}>
            跳过
          </button>
          <button
            className="tour-next"
            onClick={() => {
              if (last) onFinish();
              else go(index + 1);
            }}
          >
            {last ? "开始录入" : "下一步"}
            <ArrowRight size={17} aria-hidden="true" />
          </button>
        </div>
      </section>
    </div>
  );
}
