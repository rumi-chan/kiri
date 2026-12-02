import { afterEach, describe, expect, it, vi } from "vitest";
import { readUnsentDeletedMedia } from "~/app/content/fb-unsent-media-read";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const setup = () => {
  const read = vi
    .fn()
    .mockResolvedValue(new Blob(["hello"], { type: "audio/wav;codecs=1" }));
  const modules: Record<string, unknown> = {
    MAWBridgeSendAndReceive: { sendAndReceive: read },
    WAHashUtils: { stringToPlaintextHash: (x: string) => x },
  };
  vi.stubGlobal("window", {
    require: (name: string) => modules[name],
    setTimeout,
  });
  return read;
};
const media = { hash: "hash", size: 5, name: "test.wav" };
const helloHash = "LPJNul-wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ";
describe("deleted media reader", () => {
  it("only reads when invoked and normalizes codec MIME parameters", async () => {
    const read = setup();
    expect(read).not.toHaveBeenCalled();
    const result = await readUnsentDeletedMedia(media, () => true);
    expect(result).toMatchObject({
      mime: "audio/wav",
      size: 5,
      dataUrl: "data:audio/wav;base64,aGVsbG8=",
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.[2]).toMatchObject({
      description: "kiri-unsent-deleted-media",
    });
  });
  it("retries missing bytes with bounded backoff", async () => {
    vi.useFakeTimers();
    const read = setup();
    read.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const result = readUnsentDeletedMedia(media, () => true);
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({ size: 5 });
    expect(read).toHaveBeenCalledTimes(3);
  });
  it("accepts a size mismatch only when the native attachment hash matches", async () => {
    const read = setup();
    const saved = await readUnsentDeletedMedia(
      { ...media, hash: helloHash, size: 50 },
      () => true,
    );
    expect(saved).toMatchObject({
      size: 5,
      dataUrl: "data:audio/wav;base64,aGVsbG8=",
    });
    expect(read).toHaveBeenCalledTimes(1);
  });
  it.each(["hell", "jello"])(
    "rejects truncated or altered bytes (%s)",
    async (bytes) => {
      const read = setup();
      read.mockResolvedValue(new Blob([bytes], { type: "image/jpeg" }));
      const saved = await readUnsentDeletedMedia(
        { ...media, hash: helloHash, size: 50 },
        () => true,
      );
      expect(saved).toBeUndefined();
      expect(read).toHaveBeenCalledTimes(3);
    },
  );
  it("drops a verified Blob before encoding if consent changes during hashing", async () => {
    const read = setup();
    let current = true;
    const blob = new Blob(["hello"]);
    const arrayBuffer = vi.spyOn(blob, "arrayBuffer");
    read.mockResolvedValue(blob);
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "digest").mockImplementation(async (...args) => {
      const result = await digest(...args);
      current = false;
      return result;
    });
    await expect(
      readUnsentDeletedMedia(
        { ...media, hash: helloHash, size: 50 },
        () => current,
      ),
    ).resolves.toBeUndefined();
    expect(arrayBuffer).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("never reads while disabled and drops a result invalidated during the read", async () => {
    const read = setup();
    await expect(
      readUnsentDeletedMedia(media, () => false),
    ).resolves.toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    let current = true;
    read.mockImplementation(async () => {
      current = false;
      return new Blob(["hello"]);
    });
    await expect(
      readUnsentDeletedMedia(media, () => current),
    ).resolves.toBeUndefined();
  });
  it("rejects oversized bytes and incomplete copies", async () => {
    vi.useFakeTimers();
    const read = setup();
    const digest = vi.spyOn(crypto.subtle, "digest");
    read.mockResolvedValue(new Blob([new Uint8Array(25 * 1024 * 1024 + 1)]));
    await expect(
      readUnsentDeletedMedia({ ...media, hash: helloHash }, () => true),
    ).resolves.toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    expect(digest).not.toHaveBeenCalled();
    read.mockClear().mockResolvedValue(new Blob(["short"]));
    const pending = readUnsentDeletedMedia({ ...media, size: 6 }, () => true);
    await vi.runAllTimersAsync();
    expect(await pending).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(3);
  });
});
