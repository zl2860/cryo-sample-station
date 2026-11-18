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
}) {
  const results = searchBoxes(state, search, filter);
  return (
    <section className="box-library" aria-label="已录盒子">
      <div className="library-summary">
        <div>
          <Box size={21} />
          <strong>{state.boxes.length}</strong>
          <span>个盒子</span>
        </div>
        <span>已录 {state.samples.length} 管 · 点盒图查看管号</span>
      </div>
      <div className="list-toolbar">
        <div className="search-field">
          <Search size={20} />
          <input
            type="search"
            aria-label="模糊查询管号或盒子名称"
            placeholder="输入部分管号或盒子名称"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            autoComplete="off"
            autoCapitalize="off"
          />
          {search && (
            <button
              className="clear-search"
              aria-label="清空查询"
              onClick={() => onSearch("")}
            >
              <X size={17} />
            </button>
          )}
        </div>
        <div className="filter-tabs" aria-label="盒子状态">
          {[
            ["all", "全部"],
            ["working", "录入中"],
            ["complete", "已完成"],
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
      <p className="library-search-note" role="status">
        {results.query
          ? `找到 ${results.boxes.length} 个盒子，${results.matches.length} 个匹配管号`
          : "支持部分号码查询，不区分字母大小写。"}
      </p>
      {results.matches.length > 0 && (
        <div className="sample-search-results" aria-label="匹配管号">
          {results.matches.map(({ sample, box }) => (
            <button key={sample.id} onClick={() => onOpen(box, sample.slot)}>
              <span className="search-slot">
                {slotLabel(sample.slot, box.cols)}
              </span>
              <span>
                <strong>{sample.code}</strong>
                <small>{box.name}</small>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </div>
      )}
      <div className="box-cards">
        {results.boxes.map(({ box, samples, matching }) => {
          const slots = new Map(samples.map((sample) => [sample.slot, sample]));
          const matchedSlots = new Set(matching.map((sample) => sample.slot));
          return (
            <button
              className="box-card"
              key={box.id}
              aria-label={`查看盒子 ${box.name}`}
              onClick={() => onOpen(box, matching[0]?.slot)}
            >
              <div className="box-card-top">
                <div className="box-icon">
                  <Box size={22} />
                </div>
                <span
                  className={`pill ${box.completedAt ? "green" : "neutral"}`}
                >
                  {box.completedAt ? "已完成" : "录入中"}
                </span>
              </div>
              <h2>{box.name}</h2>
              <p>
                {box.rows} × {box.cols} · {box.operator}
              </p>
              <div
                className="mini-matrix"
                aria-hidden="true"
                style={{
                  gridTemplateColumns: `repeat(${box.cols}, 1fr)`,
                  "--preview-rows": box.rows,
                  "--preview-cols": box.cols,
                }}
              >
                {Array.from({ length: box.rows * box.cols }, (_, index) => (
                  <i
                    key={index}
                    className={`${slots.has(index) ? (slots.get(index).code === null ? "blank" : "filled") : ""} ${matchedSlots.has(index) ? "matched" : ""}`}
                  />
                ))}
              </div>
              <div className="card-bottom">
                <strong>
                  {samples.length}
                  <small> / {box.rows * box.cols} 管</small>
                </strong>
                <ChevronRight size={18} />
              </div>
              {matching.length > 0 && (
                <span className="box-match-count">
                  {matching.length} 个管号匹配
                </span>
              )}
              {box.location.freezer && (
                <div className="location-small">
                  <MapPin size={13} />
                  {Object.values(box.location).filter(Boolean).join(" / ")}
                </div>
              )}
            </button>
          );
        })}
      </div>
      {!results.boxes.length && (
        <div className="library-empty">
          <PackageCheck size={32} />
          <h2>
            {results.query
              ? "没有找到匹配的盒子或管号"
              : state.boxes.length
                ? "当前分类下没有盒子"
                : "还没有建立样本盒"}
          </h2>
          <p>
            {results.query
              ? "试试更短的一段号码，或切换到「全部」。"
              : "建立并命名一盒后，这里会显示对应的盒图。"}
          </p>
        </div>
      )}
      <button className="library-new secondary" onClick={onNew}>
        <Plus size={18} />
        新建并命名盒子
      </button>
    </section>
  );
}
