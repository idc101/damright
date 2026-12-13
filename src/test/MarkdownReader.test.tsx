import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { MarkdownReader, normalizeRelativePath } from "../components/common/MarkdownReader";
import { Photo } from "../types";
import { ApiProvider } from "../services/ApiProvider";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((path) => `/api/asset?path=${path}`),
}));

const mockPhoto: Photo = {
  id: "post-1",
  path: "/photos/2024/07-14-hiking/post.md",
  thumb_path: "/thumbs/post.svg",
  exposure: 0,
  rating: 4,
  rejected: false,
  tags: "hiking,mountains",
  orientation: 1,
  mime_type: "text/markdown",
  capture_time: "2024-07-14 10:00:00",
  title: "Mount Rainier Hike",
  event: "Summer Trip 2024",
  description: "An unforgettable trek through wildflowers and alpine ridges.",
};

const sampleMarkdown = `---
title: "Mount Rainier Hike"
date: "2024-07-14 10:00:00"
---

# Skyline Trail Adventure

We started early from Paradise Visitor Center.

> The mountains are calling and I must go.

## Highlights
- **Stunning views** of the glaciers
- *Wildflowers* in full bloom
- High altitude alpine meadows

\`\`\`
GPS: 46.8523, -121.7603
\`\`\`

![Summit Peak](summit.jpg)
`;

describe("MarkdownReader", () => {
  it("renders frontmatter-stripped markdown content with headings, lists, quotes, and images", () => {
    render(
      <ApiProvider>
        <MarkdownReader photo={mockPhoto} content={sampleMarkdown} variant="lightbox" />
      </ApiProvider>
    );

    expect(screen.getByText("Mount Rainier Hike")).toBeInTheDocument();
    expect(screen.getByText("Summer Trip 2024")).toBeInTheDocument();
    expect(screen.getByText("#hiking")).toBeInTheDocument();
    expect(screen.getByText("Skyline Trail Adventure")).toBeInTheDocument();
    expect(screen.getByText("We started early from Paradise Visitor Center.")).toBeInTheDocument();
    expect(screen.getByText("The mountains are calling and I must go.")).toBeInTheDocument();
    expect(screen.getByText("Highlights")).toBeInTheDocument();
    expect(screen.getByText("Stunning views")).toBeInTheDocument();
    expect(screen.getByText("Wildflowers")).toBeInTheDocument();

    const img = screen.getByAltText("Summit Peak");
    expect(img).toBeInTheDocument();
    expect(img.getAttribute("src")).toBe("/api/asset?path=/photos/2024/07-14-hiking/summit.jpg");
  });

  it("normalizes relative parent paths (../) for standalone and inline images", () => {
    const mdWithRelative = `
![Sibling Folder](../07-15-beach/waves.jpg)

Inline ![Nested](../../2023/2023-08-31 Banfield BBQ/20130831T235113-3db.JPG) and ![Dot](./local.jpg) and ![Remote](https://example.com/pic.jpg).
`;

    render(
      <ApiProvider>
        <MarkdownReader photo={mockPhoto} content={mdWithRelative} variant="lightbox" />
      </ApiProvider>
    );

    expect(screen.getByAltText("Sibling Folder").getAttribute("src")).toBe(
      "/api/asset?path=/photos/2024/07-15-beach/waves.jpg"
    );
    expect(screen.getByAltText("Nested").getAttribute("src")).toBe(
      "/api/asset?path=/photos/2023/2023-08-31 Banfield BBQ/20130831T235113-3db.JPG"
    );
    expect(screen.getByAltText("Dot").getAttribute("src")).toBe(
      "/api/asset?path=/photos/2024/07-14-hiking/local.jpg"
    );
    expect(screen.getByAltText("Remote").getAttribute("src")).toBe("https://example.com/pic.jpg");
  });

  it("normalizeRelativePath handles relative, absolute, and Windows base directories", () => {
    expect(
      normalizeRelativePath("2013/2013-08-26 Family BBQ", "../2013-08-31 Banfield BBQ/20130831T235113-3db.JPG")
    ).toBe("2013/2013-08-31 Banfield BBQ/20130831T235113-3db.JPG");
    expect(
      normalizeRelativePath("C:\\Photos\\2013\\Trip", "../Other/img.jpg")
    ).toBe("C:/Photos/2013/Other/img.jpg");
    expect(normalizeRelativePath("", "./photo.jpg")).toBe("photo.jpg");
  });

  it("renders multiple images placed on a single markdown line", () => {
    const mdMultiLine = `
Once we found the right mall we let Holly loose in the wet play area

![Jurong East - 30](20130224T055653-977.JPG) ![Jurong East - 28](20130224T055610-65b.JPG) ![Jurong East - 26](20130224T055517-624.JPG)

Everyone was tired after wet play.
`;

    render(
      <ApiProvider>
        <MarkdownReader photo={mockPhoto} content={mdMultiLine} variant="lightbox" />
      </ApiProvider>
    );

    expect(screen.getByAltText("Jurong East - 30").getAttribute("src")).toBe(
      "/api/asset?path=/photos/2024/07-14-hiking/20130224T055653-977.JPG"
    );
    expect(screen.getByAltText("Jurong East - 28").getAttribute("src")).toBe(
      "/api/asset?path=/photos/2024/07-14-hiking/20130224T055610-65b.JPG"
    );
    expect(screen.getByAltText("Jurong East - 26").getAttribute("src")).toBe(
      "/api/asset?path=/photos/2024/07-14-hiking/20130224T055517-624.JPG"
    );
  });
});
