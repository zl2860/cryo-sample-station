import React, { memo, useLayoutEffect, useRef, useState } from "react";
import { Image as ImageIcon, Plus } from "lucide-react";
import { slotLabel } from "../shared/model.mjs";
import { fitGrid } from "../shared/grid-layout.mjs";
function BoxGrid({
  box,
  samples,
  onCell,
  next,
  current,
  matches,
  small = false,
  fit,
}) {
  const rows = box?.rows || 9,
    cols = box?.cols || 9,
    map = new Map(samples.map((s) => [s.slot, s]));
  const wrap = useRef(null);
  const [geometry, setGeometry] = useState(null);
  const fitHeight = fit?.height,
    fitCell = fit?.cell;
  useLayoutEffect(() => {
    if (!fitHeight || !wrap.current) return;
    const resize = () =>
      setGeometry(
        fitGrid({
          width: wrap.current.clientWidth,
          rows,
          cols,
          height: fitHeight,
          maxCell: fitCell,
        }),
      );
    const observer = new ResizeObserver(resize);
    observer.observe(wrap.current);
    resize();
    return () => observer.disconnect();
  }, [rows, cols, fitHeight, fitCell]);
  return (
    <div
      ref={wrap}
      className={`box-grid-wrap ${small ? "small-grid" : ""} ${fit ? "fitted-grid-wrap" : ""}`}
    >
      <div
        className={`box-grid ${cols > 10 ? "dense-grid" : ""} ${fit ? "fitted-grid" : ""}`}
        style={{
          "--grid-columns": cols,
          "--grid-rows": rows,
          ...(geometry
            ? {
                "--cell-size": `${geometry.cell}px`,
                "--axis-size": `${geometry.axis}px`,
                "--cell-gap": `${geometry.gap}px`,
              }
            : {}),
          gridTemplateColumns: `18px repeat(${cols}, minmax(0,1fr))`,
        }}
      >
        <span className="orientation">↘</span>
        {Array.from({ length: cols }, (_, i) => (
          <span className="grid-axis" key={`col${i}`}>
            {i + 1}
          </span>
        ))}
        {Array.from({ length: rows }, (_, row) => (
          <React.Fragment key={row}>
            <span className="grid-axis">{String.fromCharCode(65 + row)}</span>
            {Array.from({ length: cols }, (_, col) => {
              const index = row * cols + col,
                sample = map.get(index),
                isNext = index === next,
                isCurrent = index === current;
              return (
                <button
                  key={col}
                  className={`slot ${sample ? (sample.code === null ? "slot-blank" : "slot-filled") : ""} ${sample?.image ? "slot-photo" : ""} ${isNext ? "slot-next" : ""} ${isCurrent ? "slot-current" : ""} ${matches?.has(index) ? "slot-match" : ""}`}
                  aria-current={isCurrent ? "step" : undefined}
                  onClick={() => onCell?.(sample, index)}
                  aria-label={`${slotLabel(index, cols)} ${sample ? (sample.code ?? (sample.image ? "图片标签待补编号" : "空标签待核对")) : isNext ? "下一格" : "未使用"}`}
                  title={`${slotLabel(index, cols)} · ${sample ? (sample.code ?? (sample.image ? "图片标签" : "空标签")) : isNext ? "下一格" : "未使用"}`}
                  disabled={!onCell}
                >
                  {sample?.image ? (
                    sample.code === null ? (
                      <ImageIcon
                        className="slot-photo-icon"
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="slot-number">{index + 1}</span>
                    )
                  ) : sample ? (
                    sample.code === null ? (
                      <span>?</span>
                    ) : (
                      <span className="slot-number">{index + 1}</span>
                    )
                  ) : isNext ? (
                    <Plus size={16} />
                  ) : (
                    <span className="empty-dot" />
                  )}
                </button>
              );
            })}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}
export default memo(BoxGrid);
