import { afterEach, describe, expect, it, vi } from "vitest";
import { readUnsentDeletedMedia } from "~/app/content/fb-unsent-media-read";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const source = {
  urls: ["https://scontent.example.fbcdn.net/photo"],
  name: "photo.png",
  size: 5,
};
const setup = () => {
  vi.stubGlobal("window", { setTimeout, clearTimeout });
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      new Response("hello", { headers: { "content-type": "image/png" } }),
    );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};
describe("legacy media URL reader", () => {
  it("reads only when called, omits credentials and uses response MIME", async () => {
    const fetcher = setup();
    expect(fetcher).not.toHaveBeenCalled();
    const saved = await readUnsentDeletedMedia(source, () => true);
    expect(saved).toMatchObject({
      mime: "image/png",
      size: 5,
      dataUrl: "data:image/png;base64,aGVsbG8=",
    });
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      credentials: "omit",
      redirect: "error",
    });
  });
  it("keeps the complete CDN rendition even when upload size differs", async () => {
    setup();
    expect(
      await readUnsentDeletedMedia({ ...source, size: 100 }, () => true),
    ).toMatchObject({ mime: "image/png", size: 5 });
  });
  it("uses a safe native MIME hint only when the CDN returns generic bytes", async () => {
    const fetcher = setup();
    fetcher.mockImplementation(
      async () =>
        new Response("hello", {
          headers: { "content-type": "application/octet-stream" },
        }),
    );
    expect(
      await readUnsentDeletedMedia(
        { ...source, mime: "audio/mpeg" },
        () => true,
      ),
    ).toMatchObject({ mime: "audio/mpeg" });
    expect(
      await readUnsentDeletedMedia(
        { ...source, mime: "text/html" },
        () => true,
      ),
    ).toMatchObject({ mime: "application/octet-stream" });
  });
  it.each([
    "http://scontent.example.fbcdn.net/x",
    "https://fbcdn.net.attacker.example/x",
    "https://localhost/x",
    "https://user:pass@fbcdn.net/x",
  ])("rejects untrusted URL %s", async (url) => {
    const fetcher = setup();
    await expect(
      readUnsentDeletedMedia({ ...source, urls: [url] }, () => true),
    ).resolves.toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects declared oversize before reading a body and stops oversized streams", async () => {
    vi.useFakeTimers();
    const fetcher = setup();
    fetcher.mockImplementation(
      async () =>
        new Response("x", {
          headers: { "content-length": String(25 * 1024 * 1024 + 1) },
        }),
    );
    const pending = readUnsentDeletedMedia(source, () => true);
    await vi.runAllTimersAsync();
    expect(await pending).toBeUndefined();
    const cancel = vi.fn();
    fetcher.mockImplementation(
      async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(25 * 1024 * 1024));
              c.enqueue(new Uint8Array(1));
            },
            cancel,
          }),
        ),
    );
    const stream = readUnsentDeletedMedia(
      { ...source, size: undefined },
      () => true,
    );
    await vi.runAllTimersAsync();
    expect(await stream).toBeUndefined();
    expect(cancel).toHaveBeenCalled();
  });
  it("drops in-flight bytes when consent changes", async () => {
    let current = true;
    const fetcher = setup();
    fetcher.mockImplementation(async () => {
      current = false;
      return new Response("hello");
    });
    await expect(
      readUnsentDeletedMedia(source, () => current),
    ).resolves.toBeUndefined();
  });
  it("tries the native fallback URL after an unavailable primary", async () => {
    vi.useFakeTimers();
    const fetcher = setup();
    fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const fallback = "https://lookaside.fbsbx.com/file";
    const result = readUnsentDeletedMedia(
      { ...source, urls: [source.urls[0] as string, fallback] },
      () => true,
    );
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({ size: 5 });
    expect(fetcher.mock.calls[1]?.[0]).toBe(fallback);
  });
  it("aborts hung reads with a bounded retry budget", async () => {
    vi.useFakeTimers();
    const fetcher = setup();
    fetcher.mockImplementation(
      (_url, { signal }: RequestInit) =>
        new Promise((_resolve, reject) =>
          signal?.addEventListener("abort", () =>
            reject(new DOMException("timeout", "AbortError")),
          ),
        ),
    );
    const result = readUnsentDeletedMedia(source, () => true);
    await vi.runAllTimersAsync();
    expect(await result).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("rejects redirects to an unrelated origin", async () => {
    vi.useFakeTimers();
    const fetcher = setup();
    fetcher.mockImplementation(async () => {
      const response = new Response("hello");
      Object.defineProperty(response, "url", {
        value: "https://attacker.example/file",
      });
      return response;
    });
    const result = readUnsentDeletedMedia(source, () => true);
    await vi.runAllTimersAsync();
    expect(await result).toBeUndefined();
  });
});
