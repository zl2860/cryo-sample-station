import React from "react";
import {
  Box,
  Search,
  X,
  ChevronRight,
  Plus,
  MapPin,
  PackageCheck,
} from "lucide-react";
import { searchBoxes } from "../shared/box-search.mjs";
import { slotLabel } from "../shared/model.mjs";

export default function BoxLibrary({
  state,
  search,
  onSearch,
  filter,
  onFilter,
  onOpen,
  onNew,
  heading = false,
}) {
  const results = searchBoxes(state, search, filter);
  return (
    <section className="box-library" aria-label="样本盒列表">
      {heading && (
        <div className="library-heading">
          <h2>样本盒</h2>
          <button className="primary" onClick={onNew}>
            <Plus size={17} />
            新建样本盒
          </button>
        </div>
      )}
      <div className="list-toolbar">
        <div className="search-field">
          <Search size={18} />
          <input
            type="search"
            aria-label="搜索编号或样本盒名称"
            placeholder="搜索编号或样本盒名称"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            autoComplete="off"
            autoCapitalize="off"
          />
          {search && (
            <button
              className="clear-search"
              aria-label="清空搜索"
              onClick={() => onSearch("")}
            >
              <X size={16} />
            </button>
          )}
        </div>
        <div className="filter-tabs" aria-label="样本盒状态">
          {[
            ["all", "全部"],
            ["working", "录入中"],
            ["complete", "已录满"],
          ].map(([id, label]) => (
            <button
              key={id}
              className={filter === id ? "active" : ""}
              aria-pressed={filter === id}
              onClick={() => onFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="library-count" role="status">
        {results.query
          ? `找到 ${results.boxes.length} 个样本盒，${results.matches.length} 个匹配管号`
          : `共 ${state.boxes.length} 个样本盒，已录 ${state.samples.length} 管`}
      </p>
      {results.matches.length > 0 && (
        <div className="search-results" aria-label="匹配管号">
          {results.matches.map(({ sample, box }) => (
            <button key={sample.id} onClick={() => onOpen(box, sample.slot)}>
              <span className="slot-chip">
                {slotLabel(sample.slot, box.cols)}
              </span>
              <span className="search-result-main">
                <strong>{sample.code}</strong>
                <small>{box.name}</small>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      )}
      <div className="box-list">
        {results.boxes.map(({ box, samples, matching }) => {
          const total = box.rows * box.cols;
          return (
            <button
              className="box-row"
              key={box.id}
              aria-label={`打开样本盒 ${box.name}`}
              onClick={() => onOpen(box, matching[0]?.slot)}
            >
              <span className="box-row-icon">
                <Box size={18} />
              </span>
              <span className="box-row-main">
                <span className="box-row-title">
                  <strong>{box.name}</strong>
                  <span
                    className={`pill ${box.completedAt ? "green" : "neutral"}`}
                  >
                    {box.completedAt ? "已录满" : "录入中"}
                  </span>
                </span>
                <span className="box-row-meta">
                  {box.rows} × {box.cols} 格 · {box.operator}
                  {matching.length ? ` · ${matching.length} 个匹配` : ""}
                </span>
                {box.location.freezer && (
                  <span className="box-row-location">
                    <MapPin size={12} />
                    {Object.values(box.location).filter(Boolean).join(" / ")}
                  </span>
                )}
                <span className="box-row-progress">
                  <span className="bar-track">
                    <i
                      className={box.completedAt ? "is-complete" : ""}
                      style={{
                        width: `${total ? (samples.length / total) * 100 : 0}%`,
                      }}
                    />
                  </span>
                  <span className="box-row-count">
                    {samples.length} / {total} 管
                  </span>
                </span>
              </span>
              <ChevronRight size={18} />
            </button>
          );
        })}
      </div>
      {!results.boxes.length && (
        <div className="empty-state">
          <PackageCheck size={26} />
          <h2>
            {results.query
              ? "没有匹配的样本盒"
              : state.boxes.length
                ? "当前筛选下没有样本盒"
                : "还没有样本盒"}
          </h2>
          <p>
            {results.query
              ? "换一段更短的编号，或切回「全部」筛选。"
              : "新建样本盒后开始扫码录入，样本盒会显示在这里。"}
          </p>
          <div className="empty-state-actions">
            {results.query ? (
              <button className="secondary" onClick={() => onSearch("")}>
                清除搜索
              </button>
            ) : (
              <button className="primary" onClick={onNew}>
                <Plus size={17} />
                新建样本盒
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
