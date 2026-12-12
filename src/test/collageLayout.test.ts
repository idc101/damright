import { describe, expect, it } from "vitest";
import {
  computeCollageLayout,
  getPhotoAspectRatio,
  isCollageablePhoto,
  CollageItemInput,
  CollagePlacement,
} from "../utils/collageLayout";
import { Photo } from "../types";

function makePhoto(overrides: Partial<Photo> = {}): Photo {
  return {
    id: "p1",
    path: "/photos/1.jpg",
    thumb_path: "/thumbs/1.jpg",
    exposure: 0,
    rating: 0,
    rejected: false,
    tags: "",
    orientation: 1,
    mime_type: "image/jpeg",
    width: 3000,
    height: 2000,
    ...overrides,
  };
}

function assertValidPlacements(
  placements: CollagePlacement[],
  canvasWidth: number,
  canvasHeight: number,
  margin: number,
  expectedCount: number
) {
  expect(placements).toHaveLength(expectedCount);

  const EPS = 1e-3;
  for (const p of placements) {
    expect(p.width).toBeGreaterThan(0);
    expect(p.height).toBeGreaterThan(0);
    expect(p.x).toBeGreaterThanOrEqual(margin - EPS);
    expect(p.y).toBeGreaterThanOrEqual(margin - EPS);
    expect(p.x + p.width).toBeLessThanOrEqual(canvasWidth - margin + EPS);
    expect(p.y + p.height).toBeLessThanOrEqual(canvasHeight - margin + EPS);
  }

  // Verify no pair of placements overlaps
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const a = placements[i];
      const b = placements[j];
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      const overlaps = overlapX > EPS && overlapY > EPS;
      expect(overlaps).toBe(false);
    }
  }
}

describe("isCollageablePhoto", () => {
  it("accepts standard image types", () => {
    expect(isCollageablePhoto(makePhoto({ mime_type: "image/jpeg", path: "/a.jpg" }))).toBe(true);
    expect(isCollageablePhoto(makePhoto({ mime_type: "image/heic", path: "/a.heic" }))).toBe(true);
    expect(isCollageablePhoto(makePhoto({ mime_type: "image/png", path: "/a.png" }))).toBe(true);
  });

  it("rejects video and markdown files", () => {
    expect(isCollageablePhoto(makePhoto({ mime_type: "video/mp4", path: "/a.mp4" }))).toBe(false);
    expect(isCollageablePhoto(makePhoto({ mime_type: "application/octet-stream", path: "/clip.mov" }))).toBe(false);
    expect(isCollageablePhoto(makePhoto({ mime_type: "text/markdown", path: "/notes.md" }))).toBe(false);
  });
});

describe("getPhotoAspectRatio", () => {
  it("calculates ratio from width and height", () => {
    expect(getPhotoAspectRatio(makePhoto({ width: 4000, height: 3000 }))).toBeCloseTo(4 / 3, 5);
    expect(getPhotoAspectRatio(makePhoto({ width: 2000, height: 3000 }))).toBeCloseTo(2 / 3, 5);
  });

  it("accounts for non-destructive crop rectangle", () => {
    // 4000x2000 cropped to half width => 2000x2000 => 1:1
    const photo = makePhoto({
      width: 4000,
      height: 2000,
      crop_left: 0.25,
      crop_right: 0.75,
      crop_top: 0,
      crop_bottom: 1,
    });
    expect(getPhotoAspectRatio(photo)).toBeCloseTo(1.0, 5);
  });

  it("swaps dimensions when crop_angle is 90 or 270", () => {
    const photo = makePhoto({ width: 3000, height: 2000, crop_angle: 90 });
    expect(getPhotoAspectRatio(photo)).toBeCloseTo(2 / 3, 5);
  });

  it("prefers measured ratio when provided", () => {
    const photo = makePhoto({ width: 3000, height: 2000 });
    expect(getPhotoAspectRatio(photo, 0.5)).toBeCloseTo(0.5, 5);
  });

  it("falls back to 4:3 when dimensions are missing", () => {
    const photo = makePhoto({ width: null, height: null });
    expect(getPhotoAspectRatio(photo)).toBeCloseTo(4 / 3, 5);
  });
});

describe("computeCollageLayout", () => {
  it("returns empty placements for 0 photos", () => {
    const res = computeCollageLayout([], {
      canvasWidth: 3000,
      canvasHeight: 2000,
      gap: 20,
      margin: 40,
      mode: "auto",
    });
    expect(res.placements).toHaveLength(0);
    expect(res.fillRatio).toBe(0);
  });

  it("handles any number of images (1 through 25) with mixed orientations without overlap or overflow", () => {
    const ratios = [1.5, 0.67, 1.0, 1.78, 0.75, 2.4, 0.56, 1.33];
    const counts = [1, 2, 3, 4, 5, 7, 10, 15, 25];

    for (const count of counts) {
      const items: CollageItemInput[] = Array.from({ length: count }, (_, i) => ({
        id: `p${i}`,
        aspectRatio: ratios[i % ratios.length],
      }));

      for (const mode of ["auto", "rows", "columns", "grid-fit", "grid-fill"] as const) {
        const res = computeCollageLayout(items, {
          canvasWidth: 3600,
          canvasHeight: 2400,
          gap: 24,
          margin: 48,
          mode,
        });

        assertValidPlacements(res.placements, 3600, 2400, 48, count);
        expect(res.fillRatio).toBeGreaterThan(0);
        expect(res.fillRatio).toBeLessThanOrEqual(1);

        // Non-fill modes must preserve each photo's exact aspect ratio
        if (mode !== "grid-fill") {
          for (const placement of res.placements) {
            const orig = items.find((it) => it.id === placement.photo_id)!;
            const actualRatio = placement.width / placement.height;
            expect(actualRatio).toBeCloseTo(orig.aspectRatio, 3);
            expect(placement.fit_mode).toBe("contain");
          }
        }
      }
    }
  });

  it("chooses columns layout in auto mode for 1 portrait + 2 landscapes on a 3:2 canvas for near-full coverage", () => {
    const items: CollageItemInput[] = [
      { id: "portrait", aspectRatio: 2 / 3 },
      { id: "land1", aspectRatio: 3 / 2 },
      { id: "land2", aspectRatio: 3 / 2 },
    ];
    const res = computeCollageLayout(items, {
      canvasWidth: 3600,
      canvasHeight: 2400,
      gap: 20,
      margin: 40,
      mode: "auto",
    });

    expect(res.resolvedMode).toBe("columns");
    expect(res.fillRatio).toBeGreaterThan(0.88);
    assertValidPlacements(res.placements, 3600, 2400, 40, 3);
  });

  it("centers composition with balanced white space when photos do not match canvas aspect ratio", () => {
    // Single portrait image on a wide 16:9 canvas => centered horizontally with equal white space left & right
    const items: CollageItemInput[] = [{ id: "tall", aspectRatio: 0.5 }];
    const res = computeCollageLayout(items, {
      canvasWidth: 1600,
      canvasHeight: 900,
      gap: 0,
      margin: 50,
      mode: "auto",
    });

    assertValidPlacements(res.placements, 1600, 900, 50, 1);
    const p = res.placements[0];
    expect(p.height).toBeCloseTo(800, 2);
    expect(p.width).toBeCloseTo(400, 2);
    const leftSpace = p.x;
    const rightSpace = 1600 - (p.x + p.width);
    expect(leftSpace).toBeCloseTo(rightSpace, 2);
  });

  it("centers incomplete last row in uniform grid modes", () => {
    // 5 square photos on a 3x2 grid => 2 items on bottom row centered horizontally
    const items: CollageItemInput[] = Array.from({ length: 5 }, (_, i) => ({
      id: `s${i}`,
      aspectRatio: 1,
    }));
    const res = computeCollageLayout(items, {
      canvasWidth: 3000,
      canvasHeight: 2000,
      gap: 20,
      margin: 40,
      mode: "grid-fit",
    });

    assertValidPlacements(res.placements, 3000, 2000, 40, 5);
    // Find bottom row items
    const maxY = Math.max(...res.placements.map((p) => p.y));
    const bottomRow = res.placements.filter((p) => Math.abs(p.y - maxY) < 1);
    expect(bottomRow).toHaveLength(2);
    const leftEdge = Math.min(...bottomRow.map((p) => p.x));
    const rightEdge = Math.max(...bottomRow.map((p) => p.x + p.width));
    expect(leftEdge).toBeCloseTo(3000 - rightEdge, 1);
  });
});
