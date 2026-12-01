import { afterEach, describe, expect, it, vi } from "vitest";
import { readUnsentDeletedMedia } from "~/app/content/fb-unsent-media-read";

afterEach(() => {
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
    read.mockResolvedValue(new Blob([new Uint8Array(25 * 1024 * 1024 + 1)]));
    await expect(
      readUnsentDeletedMedia(media, () => true),
    ).resolves.toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    read.mockClear().mockResolvedValue(new Blob(["short"]));
    const pending = readUnsentDeletedMedia({ ...media, size: 6 }, () => true);
    await vi.runAllTimersAsync();
    expect(await pending).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(3);
  });
});
