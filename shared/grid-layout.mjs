export function fitGrid({ width, rows, cols, height = 320, maxCell = 34 }) {
  const axis = 22,
    gap = 3;
  const cell = Math.max(
    1,
    Math.min(
      maxCell,
      (width - axis - gap * cols) / cols,
      (height - axis - gap * rows) / rows,
    ),
  );
  return {
    axis,
    gap,
    cell,
    width: axis + (cell + gap) * cols,
    height: axis + (cell + gap) * rows,
  };
}
