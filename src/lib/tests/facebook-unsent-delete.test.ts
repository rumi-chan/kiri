import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUnsentDeleteCapture } from "~/app/content/fb-unsent-delete";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const revoke = {
  kind: "revoke" as const,
  accountId: "1001",
  threadJid: "1002@msgr",
  messageId: "1002@msgr.deleted",
  originalMessageId: "1002@msgr.original",
};
const setup = () => {
  let enabled = true;
  let epoch = 0;
  let now = 1000;
  let row: Record<string, unknown> | undefined = {
    messageId: revoke.originalMessageId,
    senderId: "1002",
    threadKey: "thread-key",
    text: "vault:hello",
  };
  let attachments: Record<string, unknown>[] = [];
  const candidates: unknown[] = [];
  const read = vi.fn(async () => row);
  const modules: Record<string, unknown> = {
    I64: { to_string: String, to_float: Number },
    MAWVault: { unvault: (s: string) => s.replace("vault:", "") },
    ReQL: {
      toArrayAsync: async (value: unknown) => value,
      fromTableAscending: () => ({ getKeyRange: () => attachments }),
    },
  };
  vi.stubGlobal("window", {
    setTimeout,
    clearTimeout,
    require: (name: string) => modules[name],
  });
  const capture = createUnsentDeleteCapture(
    () => (enabled ? { accountId: "1001", epoch } : null),
    (value) => candidates.push(value),
    () => now,
  );
  return {
    capture,
    candidates,
    read,
    args: [
      { messages: { index: () => ({ get: read }) }, attachments: {} },
      {
        threadJid: revoke.threadJid,
        messages: [{ msgId: revoke.originalMessageId }],
      },
    ],
    setRow: (r: typeof row) => {
      row = r;
    },
    setAttachments: (a: typeof attachments) => {
      attachments = a;
    },
    disable: () => {
      enabled = false;
      capture.clear();
    },
    invalidate: () => {
      epoch++;
    },
    expire: () => {
      now += 60_001;
    },
  };
};

describe("capture only on deletion", () => {
  it("drops staged data if native deletion fails or finishes after the capture deadline", async () => {
    const s = setup();
    s.capture.link(revoke);
    const failed = await s.capture.beforeDelete(s.args);
    failed?.(false);
    expect(s.candidates).toEqual([]);
    const pending = await s.capture.beforeDelete(s.args);
    s.expire();
    await vi.advanceTimersByTimeAsync(60_001);
    expect(vi.getTimerCount()).toBe(0);
    pending?.();
    s.capture.link(revoke);
    expect(s.candidates).toEqual([]);
  });
  it("removes unconfirmed snapshots and revoke metadata on idle expiry", async () => {
    const s = setup();
    (await s.capture.beforeDelete(s.args))?.();
    expect(vi.getTimerCount()).toBe(1);
    s.expire();
    await vi.advanceTimersByTimeAsync(60_001);
    expect(vi.getTimerCount()).toBe(0);
    s.capture.link(revoke);
    expect(s.candidates).toEqual([]);
    expect(vi.getTimerCount()).toBe(1);
    s.expire();
    await vi.advanceTimersByTimeAsync(60_001);
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([false, true])(
    "matches deletion snapshot and confirmed revoke in either order (%s)",
    async (revokeFirst) => {
      const s = setup();
      expect(s.read).not.toHaveBeenCalled();
      if (revokeFirst) s.capture.link(revoke);
      (await s.capture.beforeDelete(s.args))?.();
      if (!revokeFirst) expect(s.candidates).toEqual([]);
      s.capture.link(revoke);
      expect(s.candidates).toEqual([
        {
          accountId: "1001",
          epoch: 0,
          threadJid: revoke.threadJid,
          messageId: revoke.originalMessageId,
          tombstoneId: revoke.messageId,
          text: "hello",
        },
      ]);
    },
  );
  it("reads attachment metadata at deletion without reading Blob bytes", async () => {
    const s = setup();
    s.setRow({
      messageId: revoke.originalMessageId,
      senderId: "1002",
      threadKey: "thread-key",
    });
    s.setAttachments([
      {
        attachmentFbid: "native-hash",
        filesize: 512,
        filename: "photo.jpg",
        hasMedia: true,
      },
    ]);
    (await s.capture.beforeDelete(s.args))?.();
    s.capture.link(revoke);
    expect(s.candidates).toEqual([
      expect.objectContaining({
        media: { hash: "native-hash", size: 512, name: "photo.jpg" },
      }),
    ]);
  });
  it.each([
    { senderId: "1001" },
    { isAdminMessage: true },
    { ephemeralDurationInSec: 30 },
    { isUnsent: true },
    { isVisibilityPlaceholder: true },
  ])("excludes ineligible deletion %#", async (extra) => {
    const s = setup();
    s.setRow({
      messageId: revoke.originalMessageId,
      senderId: "1002",
      threadKey: "thread-key",
      text: "private",
      ...extra,
    });
    (await s.capture.beforeDelete(s.args))?.();
    s.capture.link(revoke);
    expect(s.candidates).toEqual([]);
  });
  it("does not archive view-once attachments, unrelated deletes, expired candidates or old epochs", async () => {
    const s = setup();
    s.setRow({
      messageId: revoke.originalMessageId,
      senderId: "1002",
      threadKey: "thread-key",
    });
    s.setAttachments([
      { attachmentFbid: "hash", hasMedia: true, ephemeralMediaViewMode: 1 },
    ]);
    (await s.capture.beforeDelete(s.args))?.();
    s.capture.link(revoke);
    expect(s.candidates).toEqual([]);
    s.setRow({
      messageId: revoke.originalMessageId,
      senderId: "1002",
      threadKey: "thread-key",
      text: "hello",
    });
    (await s.capture.beforeDelete(s.args))?.();
    s.expire();
    s.capture.link(revoke);
    expect(s.candidates).toEqual([]);
    (await s.capture.beforeDelete(s.args))?.();
    s.invalidate();
    s.capture.link(revoke);
    expect(s.candidates).toEqual([]);
    s.disable();
    (await s.capture.beforeDelete(s.args))?.();
    expect(s.candidates).toEqual([]);
  });
});
