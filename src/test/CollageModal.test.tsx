import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { CollageModal } from "../components/common/CollageModal";
import { ApiProvider } from "../services/ApiProvider";
import { Photo } from "../types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((path: string) => `asset://${path}`),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: vi.fn().mockResolvedValue("/exports/my-collage.jpg"),
}));

function makePhoto(id: string, width: number, height: number, extra: Partial<Photo> = {}): Photo {
  return {
    id,
    path: `/library/${id}.jpg`,
    thumb_path: `/thumbs/${id}.jpg`,
    exposure: 0,
    rating: 0,
    rejected: false,
    tags: "",
    orientation: 1,
    mime_type: "image/jpeg",
    width,
    height,
    ...extra,
  };
}

const selectedPhotos: Photo[] = [
  makePhoto("p1", 3000, 2000),
  makePhoto("p2", 2000, 3000),
  makePhoto("p3", 3000, 2000),
];

const quickPhotos: Photo[] = [
  makePhoto("q1", 3000, 2000, { in_quick_collection: true }),
  makePhoto("q2", 2400, 2400, { in_quick_collection: true }),
  makePhoto("q_vid", 1920, 1080, { path: "/library/clip.mp4", mime_type: "video/mp4", in_quick_collection: true }),
];

describe("CollageModal", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("renders selected photos on the live preview canvas and lets user switch to quick collection", () => {
    render(
      <ApiProvider>
        <CollageModal
          initialSource="selected"
          selectedPhotos={selectedPhotos}
          quickCollectionPhotos={quickPhotos}
          onClose={() => {}}
          onExport={async () => {}}
        />
      </ApiProvider>
    );

    expect(screen.getByTestId("collage-modal")).toBeInTheDocument();
    expect(screen.getAllByTestId("collage-tile")).toHaveLength(3);
    expect(screen.getByTestId("collage-source-selected")).toHaveTextContent("Selected (3)");
    // Non-image video is filtered out of quick collection count
    expect(screen.getByTestId("collage-source-quick")).toHaveTextContent("Quick Collection (2)");

    // Switch to Quick Collection
    fireEvent.click(screen.getByTestId("collage-source-quick"));
    expect(screen.getAllByTestId("collage-tile")).toHaveLength(2);
    expect(screen.getByTestId("collage-stats")).toHaveTextContent("1 non-image skipped");
  });

  it("allows removing a photo and resetting back to the original list", () => {
    render(
      <ApiProvider>
        <CollageModal
          initialSource="selected"
          selectedPhotos={selectedPhotos}
          quickCollectionPhotos={[]}
          onClose={() => {}}
          onExport={async () => {}}
        />
      </ApiProvider>
    );

    expect(screen.getAllByTestId("collage-tile")).toHaveLength(3);

    const removeButtons = screen.getAllByLabelText("Remove photo from collage");
    fireEvent.click(removeButtons[0]);
    expect(screen.getAllByTestId("collage-tile")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: /Reset/i }));
    expect(screen.getAllByTestId("collage-tile")).toHaveLength(3);
  });

  it("lets user pick export destination via Save As dialog and exports collage config", async () => {
    const onExport = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    const { save } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(save).mockResolvedValue("/Users/test/Desktop/vacation-collage.png");

    render(
      <ApiProvider>
        <CollageModal
          initialSource="selected"
          selectedPhotos={selectedPhotos}
          quickCollectionPhotos={quickPhotos}
          onClose={onClose}
          onExport={onExport}
        />
      </ApiProvider>
    );

    // Switch format to PNG
    fireEvent.click(screen.getByRole("button", { name: /PNG/i }));
    // Pick background color swatch
    fireEvent.click(screen.getByLabelText("Background Black"));
    // Click Save As...
    fireEvent.click(screen.getByRole("button", { name: /Save As/i }));

    await waitFor(() => {
      expect(screen.getByLabelText("Export file path")).toHaveValue(
        "/Users/test/Desktop/vacation-collage.png"
      );
    });

    // Submit export
    fireEvent.click(screen.getByTestId("collage-export-submit"));

    await waitFor(() => {
      expect(onExport).toHaveBeenCalledTimes(1);
    });

    const config = onExport.mock.calls[0][0];
    expect(config.output_path).toBe("/Users/test/Desktop/vacation-collage.png");
    expect(config.format).toBe("png");
    expect(config.background_color).toBe("#000000");
    expect(config.canvas_width).toBe(3600);
    expect(config.canvas_height).toBe(2400);
    expect(config.placements).toHaveLength(3);
    expect(onClose).toHaveBeenCalled();
  });

  it("prompts Save As dialog automatically if user clicks Export Collage without pre-selecting a path", async () => {
    const onExport = vi.fn().mockResolvedValue(undefined);
    const { save } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(save).mockResolvedValue("/Users/test/Pictures/auto-picked.jpg");

    render(
      <ApiProvider>
        <CollageModal
          initialSource="quick"
          selectedPhotos={[]}
          quickCollectionPhotos={quickPhotos}
          onClose={() => {}}
          onExport={onExport}
        />
      </ApiProvider>
    );

    fireEvent.click(screen.getByTestId("collage-export-submit"));

    await waitFor(() => {
      expect(save).toHaveBeenCalled();
      expect(onExport).toHaveBeenCalledTimes(1);
    });

    expect(onExport.mock.calls[0][0].output_path).toBe("/Users/test/Pictures/auto-picked.jpg");
    expect(onExport.mock.calls[0][0].placements).toHaveLength(2);
  });
});
