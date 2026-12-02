import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createUnsentLegacyCapture,
  getLegacyMessageIdentity,
} from "~/app/content/fb-unsent-legacy";

type Change = {
  operation: string;
  prevValue?: Record<string, unknown>;
  value?: Record<string, unknown>;
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const row = {
  threadKey: "9001",
  messageId: "mid.original",
  senderId: "1002",
  text: "hello",
  isUnsent: false,
};
const attachment = {
  threadKey: row.threadKey,
  messageId: row.messageId,
  hasMedia: true,
  filename: "photo.png",
  filesize: 5,
  playableUrl: "https://scontent.example.fbcdn.net/photo",
};
const setup = async () => {
  let context: { accountId: string; epoch: number } | null = {
    accountId: "1001",
    epoch: 0,
  };
  let messageListener: ((key: unknown, change: Change) => void) | undefined;
  let attachmentListener: ((key: unknown, change: Change) => void) | undefined;
  let commit = () => {};
  let currentAttachments: unknown[] = [];
  const unsubscribe = vi.fn();
  const emitted: unknown[] = [];
  const query = vi.fn(async () => currentAttachments);
  const db = {
    tables: {
      messages: {
        subscribe: vi.fn((cb) => {
          messageListener = cb;
          return unsubscribe;
        }),
      },
      attachments: {
        subscribe: vi.fn((cb) => {
          attachmentListener = cb;
          return unsubscribe;
        }),
      },
    },
    subscribeToCommit: vi.fn((cb) => {
      commit = cb;
      return unsubscribe;
    }),
  };
  const modules: Record<string, unknown> = {
    I64: { to_string: String, to_float: Number },
    MAWVault: { unvault: (s: string) => s },
    MessagingAttachmentType: {
      FILE: 6,
      EPHEMERAL_IMAGE: 8,
      EPHEMERAL_VIDEO: 9,
    },
    ReQL: {
      fromTableAscending: () => ({ getKeyRange: () => [] }),
      toArrayAsync: query,
    },
  };
  vi.stubGlobal("window", {
    setTimeout,
    clearTimeout,
    require: (name: string) => modules[name],
  });
  const capture = createUnsentLegacyCapture(
    () => context,
    (value) => emitted.push(value),
  );
  capture.attach({ LSDatabaseSingleton: Promise.resolve(db) });
  await Promise.resolve();
  await Promise.resolve();
  return {
    capture,
    emitted,
    db,
    unsubscribe,
    query,
    put: (
      old: Record<string, unknown> = row,
      next: Record<string, unknown> = { ...old, isUnsent: true },
    ) =>
      messageListener?.([], { operation: "put", prevValue: old, value: next }),
    add: () => messageListener?.([], { operation: "add", value: row }),
    deleteAttachment: (extra: Record<string, unknown> = {}) =>
      attachmentListener?.([], {
        operation: "delete",
        prevValue: { ...attachment, ...extra },
      }),
    commit: async () => {
      commit();
      await vi.advanceTimersByTimeAsync(0);
    },
    getCommit: () => commit,
    setAttachments: (values: unknown[]) => {
      currentAttachments = values;
    },
    setContext: (value: typeof context) => {
      context = value;
      capture.refresh();
    },
  };
};
describe("LightSpeed unsent capture", () => {
  it("uses thread-scoped native IDs without changing the archive contract", () => {
    vi.stubGlobal("window", { require: () => ({ to_string: String }) });
    expect(getLegacyMessageIdentity("1001", row)).toEqual({
      accountId: "1001",
      threadJid: "ls:9001",
      messageId: "ls:9001.mid.original",
    });
    expect(
      getLegacyMessageIdentity("1001", { ...row, messageId: "1002@msgr.id" }),
    ).toBeNull();
  });
  it("does no reads or capture on normal messages and saves text only after confirmed revoke/commit", async () => {
    const s = await setup();
    s.add();
    s.put(row, row);
    await s.commit();
    expect(s.query).not.toHaveBeenCalled();
    expect(s.emitted).toEqual([]);
    s.put();
    expect(s.emitted).toEqual([]);
    await s.commit();
    expect(s.emitted).toEqual([
      expect.objectContaining({
        text: "hello",
        epoch: 0,
        messageId: "ls:9001.mid.original",
        tombstoneId: "ls:9001.mid.original",
      }),
    ]);
  });
  it.each([true, false])(
    "joins attachment deletion metadata in either order (%s)",
    async (first) => {
      const s = await setup();
      if (first) s.deleteAttachment();
      s.put({ ...row, text: undefined });
      if (!first) s.deleteAttachment();
      await s.commit();
      expect(s.emitted).toEqual([
        expect.objectContaining({
          media: { urls: [attachment.playableUrl], size: 5, name: "photo.png" },
        }),
      ]);
    },
  );
  it("does not archive attachment deletion without a confirmed message revoke", async () => {
    const s = await setup();
    s.deleteAttachment();
    await s.commit();
    expect(s.emitted).toHaveLength(0);
  });
  it("retains native files with hasMedia=false, but skips ephemeral attachments", async () => {
    const s = await setup();
    s.deleteAttachment({ hasMedia: false, attachmentType: 6 });
    s.put({ ...row, text: undefined });
    await s.commit();
    expect(s.emitted).toHaveLength(1);
    for (const attachmentType of [8, 9]) {
      s.deleteAttachment({ attachmentType });
      s.put({ ...row, text: undefined });
      await s.commit();
    }
    expect(s.emitted).toHaveLength(1);
  });
  it("carries the native MIME hint for generic CDN responses", async () => {
    const s = await setup();
    s.deleteAttachment({ playableUrlMimeType: "audio/mpeg" });
    s.put({ ...row, text: undefined });
    await s.commit();
    expect(s.emitted).toEqual([
      expect.objectContaining({
        media: expect.objectContaining({ mime: "audio/mpeg" }),
      }),
    ]);
  });
  it.each([
    { senderId: "1001" },
    { isAdminMessage: true },
    { isUnsent: true },
    { isExpired: true },
    { ephemeralDurationInSec: 30 },
    { ephemeralExpirationTs: 100 },
    { isVisibilityPlaceholder: true },
  ])("ignores ineligible rows %#", async (extra) => {
    const s = await setup();
    s.put({ ...row, ...extra });
    await s.commit();
    expect(s.emitted).toEqual([]);
    expect(s.query).not.toHaveBeenCalled();
  });
  it("unsubscribes and discards staged data across opt-out and epoch changes", async () => {
    const s = await setup();
    s.put();
    s.setContext(null);
    await s.commit();
    expect(s.emitted).toEqual([]);
    expect(s.unsubscribe).toHaveBeenCalledTimes(3);
    s.setContext({ accountId: "1001", epoch: 1 });
    s.put();
    s.setContext({ accountId: "1001", epoch: 2 });
    await s.commit();
    expect(s.emitted).toEqual([]);
  });
  it("expires orphaned attachment metadata and remains idempotent on repeated setup", async () => {
    const s = await setup();
    s.capture.refresh();
    expect(s.db.tables.messages.subscribe).toHaveBeenCalledTimes(1);
    s.deleteAttachment();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(60_001);
    expect(vi.getTimerCount()).toBe(0);
    s.put({ ...row, text: undefined });
    await s.commit();
    expect(s.emitted).toEqual([]);
  });
  it("bounds staged revokes and keeps identical native IDs separate across threads", async () => {
    const s = await setup();
    for (let i = 0; i < 201; i++) s.put({ ...row, messageId: `mid.${i}` });
    await s.commit();
    expect(s.emitted).toHaveLength(200);
    expect(s.emitted).not.toContainEqual(
      expect.objectContaining({ messageId: `ls:${row.threadKey}.mid.0` }),
    );
    s.put({ ...row, threadKey: "9002" });
    s.put(row);
    await s.commit();
    expect(s.emitted.slice(-2)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ threadJid: "ls:9002" }),
        expect.objectContaining({ threadJid: `ls:${row.threadKey}` }),
      ]),
    );
  });
  it("keeps text without media metadata and ignores unsafe attachment sources", async () => {
    const s = await setup();
    s.put();
    await s.commit();
    expect(s.emitted).toEqual([expect.objectContaining({ text: "hello" })]);
    s.deleteAttachment({ playableUrl: "https://attacker.example/x" });
    s.put({ ...row, text: undefined });
    await s.commit();
    expect(s.emitted).toHaveLength(1);
  });
  it("does not let a stale commit callback flush a new consent epoch", async () => {
    const s = await setup();
    const oldCommit = s.getCommit();
    s.put();
    s.setContext(null);
    s.setContext({ accountId: "1001", epoch: 1 });
    s.put();
    oldCommit();
    expect(s.emitted).toEqual([]);
    await s.commit();
    expect(s.emitted).toEqual([
      expect.objectContaining({ epoch: 1, text: "hello" }),
    ]);
  });
});
