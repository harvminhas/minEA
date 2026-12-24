/** Layout helpers for the system relationship map (multi-column grids for large groups). */

/** Compact preview: show at most this many nodes per relationship group, then a "+N more" pill. */
export const COMPACT_GROUP_CAP = 6;
/** Groups with more nodes than this wrap into a balanced multi-column grid instead of one tall column. */
export const GRID_THRESHOLD = 3;

/** Columns for a group of `count` nodes: 1 for small groups, up to 4 for large ones. */
export function gridColumnsFor(count: number, maxCols = 4): number {
  if (count <= GRID_THRESHOLD) return 1;
  return Math.max(2, Math.min(maxCols, Math.ceil(Math.sqrt(count * 1.6))));
}

/**
 * Balanced grid positions, filled row by row. Column `anchorX` is the x of the column nearest the
 * centre; extra columns grow away from the centre (to the right when growRight, else to the left).
 * The grid is vertically centred on centerY.
 */
export function gridPositions(
  count: number,
  opts: { anchorX: number; centerY: number; colStep: number; rowStep: number; growRight: boolean; maxCols?: number }
): { x: number; y: number }[] {
  const cols = gridColumnsFor(count, opts.maxCols ?? 4);
  const rows = Math.ceil(count / cols);
  return Array.from({ length: Math.max(count, 0) }, (_, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    // Centre the last (possibly short) row.
    const inRow = row === rows - 1 ? count - row * cols : cols;
    const offset = col + (cols - inRow) / 2;
    return {
      x: opts.growRight ? opts.anchorX + offset * opts.colStep : opts.anchorX - offset * opts.colStep,
      y: opts.centerY - ((rows - 1) * opts.rowStep) / 2 + row * opts.rowStep,
    };
  });
}

/** Grid laid out below the centre, horizontally centred on centerX. */
export function bottomGridPositions(
  count: number,
  opts: { centerX: number; startY: number; colStep: number; rowStep: number; maxCols?: number }
): { x: number; y: number }[] {
  const cols = gridColumnsFor(count, opts.maxCols ?? 4);
  const rows = Math.ceil(count / cols);
  return Array.from({ length: Math.max(count, 0) }, (_, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const inRow = row === rows - 1 ? count - row * cols : cols;
    return {
      x: opts.centerX + (col - (inRow - 1) / 2) * opts.colStep,
      y: opts.startY + row * opts.rowStep,
    };
  });
}
