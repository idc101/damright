import { Photo } from "../types";

export type CollageLayoutMode = "auto" | "rows" | "columns" | "grid-fit" | "grid-fill";
export type ResolvedCollageLayoutMode = "rows" | "columns" | "grid-fit" | "grid-fill";
export type CollageFitMode = "contain" | "cover";

export interface CollageItemInput {
  id: string;
  aspectRatio: number;
}

export interface CollagePlacement {
  photo_id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fit_mode: CollageFitMode;
}

export interface CollageLayoutOptions {
  canvasWidth: number;
  canvasHeight: number;
  gap: number;
  margin: number;
  mode: CollageLayoutMode;
}

export interface CollageLayoutResult {
  canvasWidth: number;
  canvasHeight: number;
  placements: CollagePlacement[];
  fillRatio: number;
  resolvedMode: ResolvedCollageLayoutMode;
}

export interface CollageAspectPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const COLLAGE_ASPECT_PRESETS: CollageAspectPreset[] = [
  { id: "3:2", label: "3:2 Landscape (Classic Photo)", width: 3600, height: 2400 },
  { id: "16:9", label: "16:9 Widescreen", width: 3840, height: 2160 },
  { id: "4:3", label: "4:3 Standard", width: 3200, height: 2400 },
  { id: "1:1", label: "1:1 Square", width: 3000, height: 3000 },
  { id: "4:5", label: "4:5 Portrait", width: 2400, height: 3000 },
  { id: "2:3", label: "2:3 Portrait Photo", width: 2400, height: 3600 },
  { id: "a4-landscape", label: "A4 Landscape (300 DPI)", width: 3508, height: 2480 },
  { id: "a4-portrait", label: "A4 Portrait (300 DPI)", width: 2480, height: 3508 },
];

export const COLLAGE_BACKGROUND_SWATCHES = [
  { label: "White", hex: "#FFFFFF" },
  { label: "Warm White", hex: "#F8F6F1" },
  { label: "Light Gray", hex: "#E5E7EB" },
  { label: "Charcoal", hex: "#1F2937" },
  { label: "Black", hex: "#000000" },
];

const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "m4v", "avi", "mkv", "webm"]);
const MARKDOWN_EXTENSIONS = new Set(["md", "markdown"]);

/**
 * Returns true if the Photo is a raster image eligible for inclusion in a collage.
 */
export function isCollageablePhoto(photo: Photo): boolean {
  const mime = (photo.mime_type || "").toLowerCase();
  if (mime.startsWith("video/") || mime === "text/markdown") {
    return false;
  }
  const ext = photo.path.split(".").pop()?.toLowerCase() || "";
  if (VIDEO_EXTENSIONS.has(ext) || MARKDOWN_EXTENSIONS.has(ext)) {
    return false;
  }
  return true;
}

/**
 * Computes the effective display aspect ratio (width / height) of a Photo,
 * taking into account any measured thumbnail dimensions, non-destructive crop,
 * and crop rotation angle.
 */
export function getPhotoAspectRatio(photo: Photo, measuredRatio?: number): number {
  if (measuredRatio && Number.isFinite(measuredRatio) && measuredRatio > 0) {
    return clampRatio(measuredRatio);
  }

  let w = photo.width && photo.width > 0 ? photo.width : 4;
  let h = photo.height && photo.height > 0 ? photo.height : 3;

  if (
    photo.crop_top != null &&
    photo.crop_left != null &&
    photo.crop_bottom != null &&
    photo.crop_right != null
  ) {
    const cropW = Math.max(0.01, photo.crop_right - photo.crop_left);
    const cropH = Math.max(0.01, photo.crop_bottom - photo.crop_top);
    w = w * cropW;
    h = h * cropH;
  }

  if (photo.crop_angle != null) {
    const normalized = (((Math.round(photo.crop_angle) % 360) + 360) % 360);
    if (normalized === 90 || normalized === 270) {
      const tmp = w;
      w = h;
      h = tmp;
    }
  }

  return clampRatio(w / h);
}

function clampRatio(r: number): number {
  if (!Number.isFinite(r) || r <= 0) return 4 / 3;
  return Math.max(0.1, Math.min(10, r));
}

/**
 * Partitions `weights` (length n >= 1) into `k` contiguous non-empty groups (1 <= k <= n)
 * minimizing the sum of squared deviations from the ideal mean weight per group.
 */
function partitionIntoGroups(weights: number[], k: number): number[][] {
  const n = weights.length;
  if (k <= 1) {
    return [Array.from({ length: n }, (_, i) => i)];
  }
  if (k >= n) {
    return Array.from({ length: n }, (_, i) => [i]);
  }

  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + weights[i];
  }
  const target = prefix[n] / k;

  // dp[g][i] = min cost to partition first i items into g groups
  const INF = Number.POSITIVE_INFINITY;
  const dp: Float64Array[] = Array.from({ length: k + 1 }, () => {
    const arr = new Float64Array(n + 1);
    arr.fill(INF);
    return arr;
  });
  const split: Int32Array[] = Array.from({ length: k + 1 }, () => new Int32Array(n + 1));

  dp[0][0] = 0;
  for (let i = 1; i <= n; i++) {
    const diff = prefix[i] - target;
    dp[1][i] = diff * diff;
    split[1][i] = 0;
  }

  for (let g = 2; g <= k; g++) {
    for (let i = g; i <= n; i++) {
      let bestCost = INF;
      let bestJ = g - 1;
      for (let j = g - 1; j < i; j++) {
        const groupSum = prefix[i] - prefix[j];
        const diff = groupSum - target;
        const cost = dp[g - 1][j] + diff * diff;
        if (cost < bestCost) {
          bestCost = cost;
          bestJ = j;
        }
      }
      dp[g][i] = bestCost;
      split[g][i] = bestJ;
    }
  }

  // Reconstruct groups backwards
  const groups: number[][] = new Array(k);
  let cur = n;
  for (let g = k; g >= 1; g--) {
    const prev = split[g][cur];
    const indices: number[] = [];
    for (let idx = prev; idx < cur; idx++) {
      indices.push(idx);
    }
    groups[g - 1] = indices;
    cur = prev;
  }
  return groups;
}

interface CandidateLayout {
  placements: CollagePlacement[];
  fillRatio: number;
  score: number;
}

function evaluateRowPartition(
  items: CollageItemInput[],
  groups: number[][],
  canvasWidth: number,
  canvasHeight: number,
  margin: number,
  gap: number
): CandidateLayout {
  const innerW = Math.max(1, canvasWidth - 2 * margin);
  const innerH = Math.max(1, canvasHeight - 2 * margin);
  const numRows = groups.length;

  // Step 1: Compute natural row heights if every row fills innerW
  const rowGaps: number[] = [];
  const rowHeights: number[] = [];
  let sumRowHeights = 0;

  for (const row of groups) {
    const sumRatio = row.reduce((acc, idx) => acc + items[idx].aspectRatio, 0);
    const maxAllowedGap = row.length > 1 ? Math.min(gap, (innerW * 0.5) / (row.length - 1)) : 0;
    rowGaps.push(maxAllowedGap);
    const availW = Math.max(1, innerW - (row.length - 1) * maxAllowedGap);
    const h = availW / Math.max(0.01, sumRatio);
    rowHeights.push(h);
    sumRowHeights += h;
  }

  const effectiveRowGap = numRows > 1 ? Math.min(gap, (innerH * 0.5) / (numRows - 1)) : 0;
  const totalUnscaledH = sumRowHeights + (numRows - 1) * effectiveRowGap;

  // Step 2: Fit stacked rows inside (innerW, innerH) preserving exact aspect ratios
  let scale = 1;
  if (totalUnscaledH > innerH) {
    scale = innerH / totalUnscaledH;
  }

  const blockW = innerW * scale;
  const blockH = totalUnscaledH * scale;
  const offsetX = margin + (innerW - blockW) / 2;
  const offsetY = margin + (innerH - blockH) / 2;

  const placements: CollagePlacement[] = [];
  let curY = offsetY;
  let totalPhotoArea = 0;
  let minItemArea = Number.POSITIVE_INFINITY;
  let maxItemArea = 0;

  for (let r = 0; r < numRows; r++) {
    const row = groups[r];
    const h = rowHeights[r] * scale;
    const g = rowGaps[r] * scale;
    let curX = offsetX;

    for (let c = 0; c < row.length; c++) {
      const item = items[row[c]];
      const w = h * item.aspectRatio;
      placements.push({
        photo_id: item.id,
        x: curX,
        y: curY,
        width: w,
        height: h,
        fit_mode: "contain",
      });
      const area = w * h;
      totalPhotoArea += area;
      if (area < minItemArea) minItemArea = area;
      if (area > maxItemArea) maxItemArea = area;
      curX += w + g;
    }

    curY += h + effectiveRowGap * scale;
  }

  const fillRatio = Math.min(1, totalPhotoArea / (innerW * innerH));

  // Small tie-breaker favoring balanced tile sizes so no single photo is tiny next to a giant one
  const sizeRatio = maxItemArea > 0 ? minItemArea / maxItemArea : 1;
  const score = fillRatio + 0.04 * Math.sqrt(Math.max(0, sizeRatio));

  return { placements, fillRatio, score };
}

function computeJustifiedRows(
  items: CollageItemInput[],
  canvasWidth: number,
  canvasHeight: number,
  margin: number,
  gap: number
): CandidateLayout {
  const n = items.length;
  const weights = items.map((it) => it.aspectRatio);
  const maxRows = Math.min(n, 48);

  let best: CandidateLayout | null = null;
  for (let r = 1; r <= maxRows; r++) {
    const groups = partitionIntoGroups(weights, r);
    const candidate = evaluateRowPartition(items, groups, canvasWidth, canvasHeight, margin, gap);
    if (!best || candidate.score > best.score) {
      best = candidate;
    }
  }

  return best!;
}

function computeJustifiedColumns(
  items: CollageItemInput[],
  canvasWidth: number,
  canvasHeight: number,
  margin: number,
  gap: number
): CandidateLayout {
  // Mathematical dual of justified rows: transpose canvas (W <-> H) and invert aspect ratios (r -> 1/r)
  const transposedItems: CollageItemInput[] = items.map((it) => ({
    id: it.id,
    aspectRatio: 1 / it.aspectRatio,
  }));

  const transposedResult = computeJustifiedRows(
    transposedItems,
    canvasHeight,
    canvasWidth,
    margin,
    gap
  );

  const placements: CollagePlacement[] = transposedResult.placements.map((p) => ({
    photo_id: p.photo_id,
    x: p.y,
    y: p.x,
    width: p.height,
    height: p.width,
    fit_mode: p.fit_mode,
  }));

  return {
    placements,
    fillRatio: transposedResult.fillRatio,
    score: transposedResult.score,
  };
}

function computeUniformGrid(
  items: CollageItemInput[],
  canvasWidth: number,
  canvasHeight: number,
  margin: number,
  gap: number,
  fitMode: CollageFitMode
): CandidateLayout {
  const n = items.length;
  const innerW = Math.max(1, canvasWidth - 2 * margin);
  const innerH = Math.max(1, canvasHeight - 2 * margin);

  let bestCols = 1;
  let bestRows = n;
  let bestScore = -1;

  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const colGap = cols > 1 ? Math.min(gap, (innerW * 0.5) / (cols - 1)) : 0;
    const rowGap = rows > 1 ? Math.min(gap, (innerH * 0.5) / (rows - 1)) : 0;
    const cellW = (innerW - (cols - 1) * colGap) / cols;
    const cellH = (innerH - (rows - 1) * rowGap) / rows;
    if (cellW <= 0 || cellH <= 0) continue;

    let totalArea = 0;
    if (fitMode === "contain") {
      for (const item of items) {
        const fitted = fitInsideBox(cellW, cellH, item.aspectRatio);
        totalArea += fitted.width * fitted.height;
      }
    } else {
      totalArea = n * cellW * cellH;
    }

    const fill = totalArea / (innerW * innerH);
    const emptyCells = cols * rows - n;
    const wastePenalty = (emptyCells / (cols * rows)) * 0.08;
    const score = fill - wastePenalty;

    if (score > bestScore) {
      bestScore = score;
      bestCols = cols;
      bestRows = rows;
    }
  }

  const colGap = bestCols > 1 ? Math.min(gap, (innerW * 0.5) / (bestCols - 1)) : 0;
  const rowGap = bestRows > 1 ? Math.min(gap, (innerH * 0.5) / (bestRows - 1)) : 0;
  const cellW = (innerW - (bestCols - 1) * colGap) / bestCols;
  const cellH = (innerH - (bestRows - 1) * rowGap) / bestRows;

  const placements: CollagePlacement[] = [];
  let totalPhotoArea = 0;

  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / bestCols);
    const col = i % bestCols;

    // Center incomplete last row horizontally so white space is balanced
    const isLastRow = row === bestRows - 1;
    const itemsInRow = isLastRow ? n - row * bestCols : bestCols;
    const rowWidth = itemsInRow * cellW + (itemsInRow - 1) * colGap;
    const rowOffsetX = margin + (innerW - rowWidth) / 2;

    const cellX = rowOffsetX + col * (cellW + colGap);
    const cellY = margin + row * (cellH + rowGap);

    if (fitMode === "contain") {
      const fitted = fitInsideBox(cellW, cellH, items[i].aspectRatio);
      placements.push({
        photo_id: items[i].id,
        x: cellX + (cellW - fitted.width) / 2,
        y: cellY + (cellH - fitted.height) / 2,
        width: fitted.width,
        height: fitted.height,
        fit_mode: "contain",
      });
      totalPhotoArea += fitted.width * fitted.height;
    } else {
      placements.push({
        photo_id: items[i].id,
        x: cellX,
        y: cellY,
        width: cellW,
        height: cellH,
        fit_mode: "cover",
      });
      totalPhotoArea += cellW * cellH;
    }
  }

  const fillRatio = Math.min(1, totalPhotoArea / (innerW * innerH));
  return { placements, fillRatio, score: fillRatio };
}

function fitInsideBox(boxW: number, boxH: number, aspectRatio: number): { width: number; height: number } {
  const boxRatio = boxW / boxH;
  if (aspectRatio >= boxRatio) {
    const width = boxW;
    const height = width / aspectRatio;
    return { width, height };
  } else {
    const height = boxH;
    const width = height * aspectRatio;
    return { width, height };
  }
}

/**
 * Computes exact collage placements for any number of photos and mixed orientations.
 * Guarantees all placements lie within `[margin, canvas - margin]`, never overlap,
 * and preserve full image aspect ratios with balanced whitespace in non-fill modes.
 */
export function computeCollageLayout(
  rawItems: CollageItemInput[],
  options: CollageLayoutOptions
): CollageLayoutResult {
  const canvasWidth = Math.max(100, Math.round(options.canvasWidth));
  const canvasHeight = Math.max(100, Math.round(options.canvasHeight));
  const maxMargin = Math.floor(Math.min(canvasWidth, canvasHeight) * 0.4);
  const margin = Math.max(0, Math.min(options.margin, maxMargin));
  const gap = Math.max(0, options.gap);

  if (rawItems.length === 0) {
    return {
      canvasWidth,
      canvasHeight,
      placements: [],
      fillRatio: 0,
      resolvedMode: options.mode === "auto" ? "rows" : options.mode,
    };
  }

  const items = rawItems.map((it) => ({
    id: it.id,
    aspectRatio: clampRatio(it.aspectRatio),
  }));

  if (options.mode === "rows") {
    const res = computeJustifiedRows(items, canvasWidth, canvasHeight, margin, gap);
    return { canvasWidth, canvasHeight, placements: res.placements, fillRatio: res.fillRatio, resolvedMode: "rows" };
  }

  if (options.mode === "columns") {
    const res = computeJustifiedColumns(items, canvasWidth, canvasHeight, margin, gap);
    return { canvasWidth, canvasHeight, placements: res.placements, fillRatio: res.fillRatio, resolvedMode: "columns" };
  }

  if (options.mode === "grid-fit") {
    const res = computeUniformGrid(items, canvasWidth, canvasHeight, margin, gap, "contain");
    return { canvasWidth, canvasHeight, placements: res.placements, fillRatio: res.fillRatio, resolvedMode: "grid-fit" };
  }

  if (options.mode === "grid-fill") {
    const res = computeUniformGrid(items, canvasWidth, canvasHeight, margin, gap, "cover");
    return { canvasWidth, canvasHeight, placements: res.placements, fillRatio: res.fillRatio, resolvedMode: "grid-fill" };
  }

  // "auto": compare Justified Rows vs Justified Columns and pick the best composition
  const rowsCandidate = computeJustifiedRows(items, canvasWidth, canvasHeight, margin, gap);
  const colsCandidate = computeJustifiedColumns(items, canvasWidth, canvasHeight, margin, gap);

  if (colsCandidate.score > rowsCandidate.score) {
    return {
      canvasWidth,
      canvasHeight,
      placements: colsCandidate.placements,
      fillRatio: colsCandidate.fillRatio,
      resolvedMode: "columns",
    };
  }

  return {
    canvasWidth,
    canvasHeight,
    placements: rowsCandidate.placements,
    fillRatio: rowsCandidate.fillRatio,
    resolvedMode: "rows",
  };
}
