import { codeKey } from "./model.mjs";

export function searchBoxes(state, query = "", filter = "all") {
  const needle = codeKey(query);
  const grouped = new Map(state.boxes.map((box) => [box.id, []]));
  for (const sample of state.samples) grouped.get(sample.boxId)?.push(sample);
  const matches = [];
  const boxes = [];
  for (const box of state.boxes) {
    if (filter === "complete" && !box.completedAt) continue;
    if (filter === "working" && box.completedAt) continue;
    const samples = grouped.get(box.id).sort((a, b) => a.slot - b.slot);
    const matching = needle
      ? samples.filter(
          (sample) =>
            sample.code !== null && codeKey(sample.code).includes(needle),
        )
      : [];
    if (!needle || codeKey(box.name).includes(needle) || matching.length)
      boxes.push({ box, samples, matching });
    matches.push(...matching.map((sample) => ({ sample, box })));
  }
  return { boxes, matches, query: needle };
}
