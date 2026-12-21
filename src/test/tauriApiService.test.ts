import { describe, test, expect, vi, beforeEach } from "vitest";
import { TauriApiService } from "../services/tauriApiService";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((path: string) => `asset://localhost/${encodeURIComponent(path)}`),
}));

describe("TauriApiService thumbnail cache-busting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("returns bare convertFileSrc URL when no version or refresh has occurred", () => {
    const api = new TauriApiService();
    const url = api.getAssetUrl("/cache/thumbnails/e3/abc.jpg", true);
    expect(convertFileSrc).toHaveBeenCalledWith("/cache/thumbnails/e3/abc.jpg");
    expect(url).toBe(`asset://localhost/${encodeURIComponent("/cache/thumbnails/e3/abc.jpg")}`);
  });

  test("appends version query param when version is provided", () => {
    const api = new TauriApiService();
    const url = api.getAssetUrl("/cache/thumbnails/e3/abc.jpg", true, "0.5_90");
    expect(url).toBe(`asset://localhost/${encodeURIComponent("/cache/thumbnails/e3/abc.jpg")}?v=0.5_90`);
  });

  test("busts cached thumbnail URLs after refreshFolder completes", async () => {
    vi.mocked(invoke).mockResolvedValueOnce([]);
    const api = new TauriApiService();

    const before = api.getAssetUrl("/cache/thumbnails/e3/abc.jpg", true);
    await api.refreshFolder("/photos/2024");
    const after = api.getAssetUrl("/cache/thumbnails/e3/abc.jpg", true);

    expect(invoke).toHaveBeenCalledWith("refresh_folder", { folderPath: "/photos/2024" });
    expect(after).not.toBe(before);
    expect(after).toContain("?v=r1");

    const withVersion = api.getAssetUrl("/cache/thumbnails/e3/abc.jpg", true, "0.25");
    expect(withVersion).toContain("?v=0.25_r1");
  });
});
