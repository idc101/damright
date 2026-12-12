import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import {
  X,
  Shuffle,
  RotateCcw,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Trash2,
  FolderOutput,
  Download,
  LayoutGrid,
} from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { Photo } from "../../types";
import { useApi } from "../../services/ApiProvider";
import { CollageExportConfig } from "../../services/api";
import {
  COLLAGE_ASPECT_PRESETS,
  COLLAGE_BACKGROUND_SWATCHES,
  CollageLayoutMode,
  computeCollageLayout,
  getPhotoAspectRatio,
  isCollageablePhoto,
} from "../../utils/collageLayout";
import "./CollageModal.css";

export type CollageSourceMode = "selected" | "quick";

interface CollageModalProps {
  initialSource: CollageSourceMode;
  selectedPhotos: Photo[];
  quickCollectionPhotos: Photo[];
  onClose: () => void;
  onExport: (config: CollageExportConfig) => Promise<void>;
}

const RESOLUTION_SCALES = [
  { id: "standard", label: "Standard (2400px)", maxDim: 2400 },
  { id: "high", label: "High (3600px)", maxDim: 3600 },
  { id: "print", label: "Print (4800px)", maxDim: 4800 },
];

function buildDefaultFilename(format: "jpeg" | "png"): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `collage-${stamp}.${format === "png" ? "png" : "jpg"}`;
}

function getParentDir(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  return idx > 0 ? filePath.slice(0, idx) : "";
}

function replaceExtension(filePath: string, format: "jpeg" | "png"): string {
  const targetExt = format === "png" ? ".png" : ".jpg";
  if (/\.(jpe?g|png)$/i.test(filePath)) {
    return filePath.replace(/\.(jpe?g|png)$/i, targetExt);
  }
  return filePath ? `${filePath}${targetExt}` : "";
}

export const CollageModal: React.FC<CollageModalProps> = ({
  initialSource,
  selectedPhotos,
  quickCollectionPhotos,
  onClose,
  onExport,
}) => {
  const api = useApi();

  const usableSelected = useMemo(
    () => selectedPhotos.filter(isCollageablePhoto),
    [selectedPhotos]
  );
  const usableQuick = useMemo(
    () => quickCollectionPhotos.filter(isCollageablePhoto),
    [quickCollectionPhotos]
  );

  const [sourceMode, setSourceMode] = useState<CollageSourceMode>(() => {
    if (initialSource === "quick" && usableQuick.length > 0) return "quick";
    if (initialSource === "selected" && usableSelected.length > 0) return "selected";
    if (usableSelected.length > 0) return "selected";
    if (usableQuick.length > 0) return "quick";
    return initialSource;
  });

  const activeSourcePhotos = sourceMode === "quick" ? usableQuick : usableSelected;
  const skippedCount =
    sourceMode === "quick"
      ? quickCollectionPhotos.length - usableQuick.length
      : selectedPhotos.length - usableSelected.length;

  const [orderedPhotos, setOrderedPhotos] = useState<Photo[]>(activeSourcePhotos);
  const [measuredRatios, setMeasuredRatios] = useState<Record<string, number>>({});
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  // Sync orderedPhotos whenever source tab changes
  useEffect(() => {
    setOrderedPhotos(activeSourcePhotos);
  }, [activeSourcePhotos]);

  // Layout & Canvas controls
  const [layoutMode, setLayoutMode] = useState<CollageLayoutMode>("auto");
  const [presetId, setPresetId] = useState<string>("3:2");
  const [resolutionId, setResolutionId] = useState<string>("high");
  const [customWidth, setCustomWidth] = useState<number>(3600);
  const [customHeight, setCustomHeight] = useState<number>(2400);
  const [gap, setGap] = useState<number>(24);
  const [margin, setMargin] = useState<number>(48);
  const [backgroundColor, setBackgroundColor] = useState<string>("#FFFFFF");

  // Export controls
  const [format, setFormat] = useState<"jpeg" | "png">("jpeg");
  const [jpegQuality, setJpegQuality] = useState<number>(92);
  const [outputPath, setOutputPath] = useState<string>(() => {
    const lastDir = localStorage.getItem("lastCollageDestination");
    if (lastDir) {
      const sep = lastDir.includes("\\") ? "\\" : "/";
      const base = lastDir.endsWith(sep) ? lastDir : `${lastDir}${sep}`;
      return `${base}${buildDefaultFilename("jpeg")}`;
    }
    return "";
  });
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Compute effective canvas dimensions from preset + resolution or custom inputs
  const { canvasWidth, canvasHeight } = useMemo(() => {
    if (presetId === "custom") {
      return {
        canvasWidth: Math.max(200, Math.min(12000, Math.round(customWidth) || 2400)),
        canvasHeight: Math.max(200, Math.min(12000, Math.round(customHeight) || 1600)),
      };
    }
    const preset = COLLAGE_ASPECT_PRESETS.find((p) => p.id === presetId) || COLLAGE_ASPECT_PRESETS[0];
    const scaleEntry = RESOLUTION_SCALES.find((r) => r.id === resolutionId) || RESOLUTION_SCALES[1];
    const ratio = preset.width / preset.height;
    if (ratio >= 1) {
      return {
        canvasWidth: scaleEntry.maxDim,
        canvasHeight: Math.max(100, Math.round(scaleEntry.maxDim / ratio)),
      };
    }
    return {
      canvasWidth: Math.max(100, Math.round(scaleEntry.maxDim * ratio)),
      canvasHeight: scaleEntry.maxDim,
    };
  }, [presetId, resolutionId, customWidth, customHeight]);

  // Responsive preview sizing
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 640, height: 480 });

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const previewDimensions = useMemo(() => {
    const pad = 24;
    const availW = Math.max(160, stageSize.width - pad * 2);
    const availH = Math.max(160, stageSize.height - pad * 2);
    const ratio = canvasWidth / canvasHeight;
    if (availW / availH >= ratio) {
      return { width: Math.round(availH * ratio), height: Math.round(availH) };
    }
    return { width: Math.round(availW), height: Math.round(availW / ratio) };
  }, [stageSize, canvasWidth, canvasHeight]);

  // Compute collage placements
  const layout = useMemo(() => {
    const items = orderedPhotos.map((photo) => ({
      id: photo.id,
      aspectRatio: getPhotoAspectRatio(photo, measuredRatios[photo.id]),
    }));
    return computeCollageLayout(items, {
      canvasWidth,
      canvasHeight,
      gap,
      margin,
      mode: layoutMode,
    });
  }, [orderedPhotos, measuredRatios, canvasWidth, canvasHeight, gap, margin, layoutMode]);

  const photoMap = useMemo(() => {
    const map = new Map<string, Photo>();
    for (const p of orderedPhotos) {
      map.set(p.id, p);
    }
    return map;
  }, [orderedPhotos]);

  const handleImageLoad = useCallback((photoId: string, e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      const ratio = img.naturalWidth / img.naturalHeight;
      setMeasuredRatios((prev) => {
        const existing = prev[photoId];
        if (existing && Math.abs(existing - ratio) < 0.005) {
          return prev;
        }
        return { ...prev, [photoId]: ratio };
      });
    }
  }, []);

  const handleMovePhoto = useCallback((fromIndex: number, toIndex: number) => {
    setOrderedPhotos((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length || fromIndex === toIndex) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const handleRemovePhoto = useCallback((photoId: string) => {
    setOrderedPhotos((prev) => prev.filter((p) => p.id !== photoId));
  }, []);

  const handleShuffle = useCallback(() => {
    setOrderedPhotos((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [next[i], next[j]] = [next[j], next[i]];
      }
      return next;
    });
  }, []);

  const handleResetOrder = useCallback(() => {
    setOrderedPhotos(activeSourcePhotos);
  }, [activeSourcePhotos]);

  const handleSwapOrientation = useCallback(() => {
    const swapPairs: Record<string, string> = {
      "3:2": "2:3",
      "2:3": "3:2",
      "a4-landscape": "a4-portrait",
      "a4-portrait": "a4-landscape",
    };
    if (swapPairs[presetId]) {
      setPresetId(swapPairs[presetId]);
    } else {
      setCustomWidth(canvasHeight);
      setCustomHeight(canvasWidth);
      setPresetId("custom");
    }
  }, [presetId, canvasWidth, canvasHeight]);

  const handleFormatChange = useCallback((nextFormat: "jpeg" | "png") => {
    setFormat(nextFormat);
    setOutputPath((prev) => (prev ? replaceExtension(prev, nextFormat) : prev));
  }, []);

  const handleChooseDestination = useCallback(async (): Promise<string | null> => {
    try {
      const lastDir = localStorage.getItem("lastCollageDestination") || "";
      const suggestedName = buildDefaultFilename(format);
      let defaultPath = outputPath.trim();
      if (!defaultPath) {
        if (lastDir) {
          const sep = lastDir.includes("\\") ? "\\" : "/";
          defaultPath = `${lastDir.endsWith(sep) ? lastDir : `${lastDir}${sep}`}${suggestedName}`;
        } else {
          defaultPath = suggestedName;
        }
      }

      const selected = await save({
        title: "Export Collage",
        defaultPath,
        filters:
          format === "png"
            ? [{ name: "PNG Image", extensions: ["png"] }]
            : [{ name: "JPEG Image", extensions: ["jpg", "jpeg"] }],
      });

      if (selected && typeof selected === "string") {
        const finalPath = replaceExtension(selected, format);
        setOutputPath(finalPath);
        const parent = getParentDir(finalPath);
        if (parent) {
          localStorage.setItem("lastCollageDestination", parent);
        }
        return finalPath;
      }
      return null;
    } catch (err) {
      console.error("Failed to open save dialog:", err);
      return null;
    }
  }, [format, outputPath]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (layout.placements.length === 0 || isExporting) return;

    let targetPath = outputPath.trim();
    if (!targetPath) {
      const picked = await handleChooseDestination();
      if (!picked) return;
      targetPath = picked;
    } else {
      const parent = getParentDir(targetPath);
      if (parent) {
        localStorage.setItem("lastCollageDestination", parent);
      }
    }

    setIsExporting(true);
    try {
      await onExport({
        canvas_width: layout.canvasWidth,
        canvas_height: layout.canvasHeight,
        background_color: backgroundColor,
        output_path: targetPath,
        format,
        jpeg_quality: format === "jpeg" ? jpegQuality : undefined,
        placements: layout.placements,
      });
      onClose();
    } catch (err) {
      console.error("Collage export failed:", err);
    } finally {
      setIsExporting(false);
    }
  };

  // Close on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isExporting) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, isExporting]);

  const resolvedModeLabel =
    layout.resolvedMode === "rows"
      ? "Rows"
      : layout.resolvedMode === "columns"
      ? "Columns"
      : layout.resolvedMode === "grid-fit"
      ? "Grid Fit"
      : "Grid Fill";

  return (
    <div
      className="collage-modal-overlay"
      onClick={() => !isExporting && onClose()}
      data-testid="collage-modal"
    >
      <div className="collage-modal" onClick={(e) => e.stopPropagation()}>
        <div className="collage-modal-header">
          <div className="collage-header-title-group">
            <LayoutGrid size={20} className="collage-header-icon" />
            <h3>Create Collage</h3>
            <div className="collage-source-switcher" role="tablist" aria-label="Collage Photo Source">
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === "selected"}
                className={`collage-source-tab ${sourceMode === "selected" ? "active" : ""}`}
                onClick={() => setSourceMode("selected")}
                data-testid="collage-source-selected"
              >
                Selected ({usableSelected.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceMode === "quick"}
                className={`collage-source-tab ${sourceMode === "quick" ? "active" : ""}`}
                onClick={() => setSourceMode("quick")}
                data-testid="collage-source-quick"
              >
                Quick Collection ({usableQuick.length})
              </button>
            </div>
          </div>

          <button
            type="button"
            className="collage-close-btn"
            onClick={onClose}
            disabled={isExporting}
            title="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="collage-modal-body">
          {/* Left: Interactive WYSIWYG Preview Stage */}
          <div className="collage-preview-pane">
            <div className="collage-stage" ref={stageRef}>
              {orderedPhotos.length === 0 ? (
                <div className="collage-empty-state" data-testid="collage-empty-state">
                  <LayoutGrid size={40} />
                  <p>
                    {sourceMode === "quick"
                      ? "Your Quick Collection has no images yet."
                      : "No images are currently selected."}
                  </p>
                  <span>
                    Select photos in the library or press <strong>B</strong> to add photos to your Quick Collection.
                  </span>
                </div>
              ) : (
                <div
                  className="collage-canvas"
                  data-testid="collage-canvas"
                  style={{
                    width: previewDimensions.width,
                    height: previewDimensions.height,
                    backgroundColor,
                  }}
                >
                  {layout.placements.map((placement, idx) => {
                    const photo = photoMap.get(placement.photo_id);
                    if (!photo) return null;
                    const src = api.getAssetUrl(photo.thumb_path || photo.path, true);
                    const isDragged = draggedIndex === idx;
                    const isDragOver = dragOverIndex === idx && draggedIndex !== idx;

                    return (
                      <div
                        key={photo.id}
                        className={`collage-tile ${isDragged ? "dragging" : ""} ${isDragOver ? "drag-over" : ""}`}
                        data-testid="collage-tile"
                        draggable
                        onDragStart={() => setDraggedIndex(idx)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverIndex(idx);
                        }}
                        onDragLeave={() => setDragOverIndex(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (draggedIndex !== null && draggedIndex !== idx) {
                            handleMovePhoto(draggedIndex, idx);
                          }
                          setDraggedIndex(null);
                          setDragOverIndex(null);
                        }}
                        onDragEnd={() => {
                          setDraggedIndex(null);
                          setDragOverIndex(null);
                        }}
                        style={{
                          left: `${(placement.x / layout.canvasWidth) * 100}%`,
                          top: `${(placement.y / layout.canvasHeight) * 100}%`,
                          width: `${(placement.width / layout.canvasWidth) * 100}%`,
                          height: `${(placement.height / layout.canvasHeight) * 100}%`,
                        }}
                      >
                        <img
                          src={src}
                          alt={photo.title || photo.path.split(/[/\\]/).pop() || "Collage photo"}
                          style={{ objectFit: placement.fit_mode }}
                          onLoad={(e) => handleImageLoad(photo.id, e)}
                          draggable={false}
                        />
                        <div className="collage-tile-overlay">
                          <div className="collage-tile-actions">
                            <button
                              type="button"
                              onClick={() => handleMovePhoto(idx, idx - 1)}
                              disabled={idx === 0}
                              title="Move earlier"
                              aria-label="Move photo earlier"
                            >
                              <ChevronLeft size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMovePhoto(idx, idx + 1)}
                              disabled={idx === orderedPhotos.length - 1}
                              title="Move later"
                              aria-label="Move photo later"
                            >
                              <ChevronRight size={14} />
                            </button>
                            <button
                              type="button"
                              className="danger"
                              onClick={() => handleRemovePhoto(photo.id)}
                              title="Remove from collage"
                              aria-label="Remove photo from collage"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="collage-preview-toolbar">
              <div className="collage-toolbar-buttons">
                <button
                  type="button"
                  className="collage-tool-btn"
                  onClick={handleShuffle}
                  disabled={orderedPhotos.length < 2}
                  title="Shuffle photo arrangement"
                >
                  <Shuffle size={14} /> Shuffle
                </button>
                <button
                  type="button"
                  className="collage-tool-btn"
                  onClick={handleResetOrder}
                  disabled={activeSourcePhotos.length === 0}
                  title="Restore original photo list & order"
                >
                  <RotateCcw size={14} /> Reset
                </button>
                <button
                  type="button"
                  className="collage-tool-btn"
                  onClick={handleSwapOrientation}
                  title="Swap landscape / portrait canvas"
                >
                  <ArrowLeftRight size={14} /> Swap Orientation
                </button>
              </div>
              <div className="collage-stats" data-testid="collage-stats">
                {orderedPhotos.length} {orderedPhotos.length === 1 ? "image" : "images"} •{" "}
                {layout.canvasWidth}×{layout.canvasHeight}px • {Math.round(layout.fillRatio * 100)}% fill
                {layoutMode === "auto" && orderedPhotos.length > 0 ? ` (${resolvedModeLabel})` : ""}
                {skippedCount > 0 ? ` • ${skippedCount} non-image skipped` : ""}
              </div>
            </div>
          </div>

          {/* Right: Configuration & Export Controls */}
          <form className="collage-controls-pane" onSubmit={handleSubmit}>
            <div className="collage-controls-scroll">
              {/* Layout Mode */}
              <div className="collage-section">
                <label className="collage-section-label" htmlFor="collage-layout-mode">
                  Layout Style
                </label>
                <select
                  id="collage-layout-mode"
                  className="collage-select"
                  value={layoutMode}
                  onChange={(e) => setLayoutMode(e.target.value as CollageLayoutMode)}
                >
                  <option value="auto">Auto (Smart Fit — No Cropping)</option>
                  <option value="rows">Justified Rows (Preserve Aspect Ratios)</option>
                  <option value="columns">Justified Columns (Preserve Aspect Ratios)</option>
                  <option value="grid-fit">Uniform Grid (Fit with White Space)</option>
                  <option value="grid-fill">Uniform Grid (Fill / Crop Cells)</option>
                </select>
                <p className="collage-hint">
                  Drag tiles or use arrows on the preview to reorder photos.
                </p>
              </div>

              {/* Canvas Size & Aspect Ratio */}
              <div className="collage-section">
                <label className="collage-section-label" htmlFor="collage-preset">
                  Canvas Aspect & Size
                </label>
                <select
                  id="collage-preset"
                  className="collage-select"
                  value={presetId}
                  onChange={(e) => setPresetId(e.target.value)}
                >
                  {COLLAGE_ASPECT_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                  <option value="custom">Custom Dimensions...</option>
                </select>

                {presetId !== "custom" ? (
                  <div className="collage-row" style={{ marginTop: "8px" }}>
                    <label htmlFor="collage-resolution" className="collage-sub-label">
                      Resolution:
                    </label>
                    <select
                      id="collage-resolution"
                      className="collage-select compact"
                      value={resolutionId}
                      onChange={(e) => setResolutionId(e.target.value)}
                    >
                      {RESOLUTION_SCALES.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="collage-custom-dims">
                    <label>
                      W
                      <input
                        type="number"
                        min={200}
                        max={12000}
                        value={customWidth}
                        onChange={(e) => setCustomWidth(Number(e.target.value))}
                        aria-label="Custom width"
                      />
                    </label>
                    <span>×</span>
                    <label>
                      H
                      <input
                        type="number"
                        min={200}
                        max={12000}
                        value={customHeight}
                        onChange={(e) => setCustomHeight(Number(e.target.value))}
                        aria-label="Custom height"
                      />
                    </label>
                    <span>px</span>
                  </div>
                )}
              </div>

              {/* Spacing & Margins */}
              <div className="collage-section">
                <label className="collage-section-label">Spacing & White Space</label>
                <div className="collage-slider-row">
                  <label htmlFor="collage-gap">Photo Gap</label>
                  <input
                    id="collage-gap"
                    type="range"
                    min={0}
                    max={120}
                    step={4}
                    value={gap}
                    onChange={(e) => setGap(Number(e.target.value))}
                  />
                  <span className="collage-slider-val">{gap}px</span>
                </div>
                <div className="collage-slider-row">
                  <label htmlFor="collage-margin">Outer Margin</label>
                  <input
                    id="collage-margin"
                    type="range"
                    min={0}
                    max={240}
                    step={8}
                    value={margin}
                    onChange={(e) => setMargin(Number(e.target.value))}
                  />
                  <span className="collage-slider-val">{margin}px</span>
                </div>
              </div>

              {/* Background Color */}
              <div className="collage-section">
                <label className="collage-section-label">Background Color</label>
                <div className="collage-color-row">
                  {COLLAGE_BACKGROUND_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      className={`collage-swatch ${
                        backgroundColor.toUpperCase() === swatch.hex.toUpperCase() ? "active" : ""
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                      onClick={() => setBackgroundColor(swatch.hex)}
                      title={`${swatch.label} (${swatch.hex})`}
                      aria-label={`Background ${swatch.label}`}
                    />
                  ))}
                  <label className="collage-custom-color" title="Custom background color">
                    <input
                      type="color"
                      value={backgroundColor}
                      onChange={(e) => setBackgroundColor(e.target.value)}
                      aria-label="Custom background color"
                    />
                  </label>
                </div>
              </div>

              {/* Export Format & Destination */}
              <div className="collage-section">
                <label className="collage-section-label">Export Options</label>
                <div className="collage-format-toggle">
                  <button
                    type="button"
                    className={`collage-format-btn ${format === "jpeg" ? "active" : ""}`}
                    onClick={() => handleFormatChange("jpeg")}
                  >
                    JPEG
                  </button>
                  <button
                    type="button"
                    className={`collage-format-btn ${format === "png" ? "active" : ""}`}
                    onClick={() => handleFormatChange("png")}
                  >
                    PNG (Lossless)
                  </button>
                </div>

                {format === "jpeg" && (
                  <div className="collage-slider-row" style={{ marginTop: "10px" }}>
                    <label htmlFor="collage-quality">Quality</label>
                    <input
                      id="collage-quality"
                      type="range"
                      min={50}
                      max={100}
                      value={jpegQuality}
                      onChange={(e) => setJpegQuality(Number(e.target.value))}
                    />
                    <span className="collage-slider-val">{jpegQuality}%</span>
                  </div>
                )}

                <div className="collage-dest-picker">
                  <input
                    type="text"
                    className="collage-dest-input"
                    value={outputPath}
                    onChange={(e) => setOutputPath(e.target.value)}
                    placeholder="Choose export file path..."
                    aria-label="Export file path"
                  />
                  <button
                    type="button"
                    className="collage-browse-btn"
                    onClick={handleChooseDestination}
                  >
                    <FolderOutput size={15} /> Save As...
                  </button>
                </div>
              </div>
            </div>

            <div className="collage-controls-footer">
              <button
                type="button"
                className="collage-cancel-btn"
                onClick={onClose}
                disabled={isExporting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="collage-export-btn"
                disabled={isExporting || orderedPhotos.length === 0}
                data-testid="collage-export-submit"
              >
                <Download size={15} />
                {isExporting ? "Exporting..." : "Export Collage"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
