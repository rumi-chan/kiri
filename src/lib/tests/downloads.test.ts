import { describe, expect, it } from "vitest";

import {
  getDownloadableVideoUrl,
  isDownloadableVideoUrl,
} from "~/lib/downloads";

describe("downloads", () => {
  it("accepts http and https mp4 URLs", () => {
    expect(
      isDownloadableVideoUrl("https://cdn.example.com/video/sample.mp4"),
    ).toBe(true);
    expect(
      isDownloadableVideoUrl("http://cdn.example.com/video/sample.mp4"),
    ).toBe(true);
  });

  it("rejects non-mp4 or invalid URLs", () => {
    expect(
      isDownloadableVideoUrl("https://example.com/video/sample.webm"),
    ).toBe(false);
    expect(isDownloadableVideoUrl("not-a-url")).toBe(false);
    expect(isDownloadableVideoUrl(undefined)).toBe(false);
  });

  it("returns the original URL only when downloadable", () => {
    expect(
      getDownloadableVideoUrl("https://cdn.example.com/video/sample.mp4"),
    ).toBe("https://cdn.example.com/video/sample.mp4");
    expect(
      getDownloadableVideoUrl("https://cdn.example.com/video/sample.webm"),
    ).toBeUndefined();
  });
});
