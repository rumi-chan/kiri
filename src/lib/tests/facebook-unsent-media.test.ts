import { describe, expect, it } from "vitest";
import {
  decodeUnsentMedia,
  encodeUnsentMedia,
  getUnsentMediaTag,
} from "~/lib/facebook-unsent-media";
import {
  createUnsentMessageStore,
  normalizeUnsentMessages,
} from "~/lib/facebook-unsent-messages";

const now = 1_800_000_000_000;
const media = {
  id: "7ae904ed-13de-4e26-b18f-af0ee78b880f",
  name: "test.txt",
  mime: "text/plain",
  size: 5,
  dataUrl: "data:text/plain;base64,aGVsbG8=",
};
const identity = {
  accountId: "1001",
  threadJid: "1002@msgr",
  messageId: "1002@msgr.original",
};
const record = {
  ...identity,
  kind: "record",
  tombstoneId: "1002@msgr.tombstone",
  media,
};
const revoke = {
  ...identity,
  kind: "revoke",
  messageId: "1002@msgr.tombstone",
  originalMessageId: identity.messageId,
};
const lookup = { ...identity, kind: "lookup", messageId: revoke.messageId };

describe("unsent media archive", () => {
  const setup = () => {
    let value: unknown = [];
    let epoch = 0;
    let failWrite = false;
    const blobs = new Map<string, Blob>();
    const store = createUnsentMessageStore(
      {
        getValue: async () => value,
        setValue: async (next) => {
          if (failWrite) {
            failWrite = false;
            throw new Error("index write failed");
          }
          value = next;
        },
      },
      async () => ({ keepUnsentMessages: true, unsentMessageEpoch: epoch }),
      () => now,
      {
        get: async (id) => blobs.get(id),
        put: async (id, blob) => {
          blobs.set(id, blob);
        },
        retain: async (ids) => {
          for (const id of blobs.keys())
            if (!ids.includes(id)) blobs.delete(id);
        },
      },
    );
    return {
      store,
      blobs,
      value: () => value,
      invalidate: () => {
        epoch++;
      },
      failNextWrite: () => {
        failWrite = true;
      },
    };
  };

  it("keeps bytes outside the JSON index and restores media-only messages by tombstone", async () => {
    const { store, blobs, value } = setup();
    expect(await store.handle(revoke)).toEqual({ ok: true, message: null });
    expect(await store.handle(record)).toEqual({ ok: true, message: null });
    expect(JSON.stringify(value())).not.toContain("base64");
    expect(await blobs.values().next().value?.text()).toBe("hello");
    expect(await store.hasMessage(identity)).toBe(true);
    expect(await store.handle(lookup)).toEqual({
      ok: true,
      message: { savedAt: now, media },
    });
    await store.clear();
    expect(blobs.size).toBe(0);
    expect(value()).toEqual([]);
  });

  it("invalidates media after disabling and removes unreferenced blobs", async () => {
    const { store, blobs, invalidate } = setup();
    await store.handle(record);
    await store.handle(revoke);
    invalidate();
    expect(await store.handle(lookup)).toEqual({ ok: true, message: null });
    expect(blobs.size).toBe(0);
  });

  it("checks the capture epoch inside the persistence queue", async () => {
    const { store, blobs, invalidate } = setup();
    invalidate();
    expect(await store.handle({ ...record, epoch: 0 })).toEqual({ ok: false });
    expect(blobs.size).toBe(0);
  });

  it("isolates Blob keys even when different accounts reuse a media ID", async () => {
    const { store } = setup();
    await store.handle(record);
    await store.handle(revoke);
    await store.handle({
      ...record,
      accountId: "1003",
      media: { ...media, dataUrl: "data:text/plain;base64,d29ybGQ=" },
    });
    expect(await store.handle(lookup)).toEqual({
      ok: true,
      message: { media, savedAt: now },
    });
  });

  it("does not replace frozen media bytes when a stale capture reuses the same ID", async () => {
    const { store } = setup();
    await store.handle(record);
    await store.handle(revoke);
    await store.handle({
      ...record,
      media: { ...media, dataUrl: "data:text/plain;base64,d29ybGQ=" },
    });
    expect(await store.handle(lookup)).toEqual({
      ok: true,
      message: { media, savedAt: now },
    });
  });

  it("preserves existing bytes if an index write fails during eviction", async () => {
    const { store, blobs, failNextWrite } = setup();
    await store.handle(record);
    for (let i = 0; i < 199; i++)
      await store.handle({
        ...identity,
        messageId: `1002@msgr.text-${i}`,
        kind: "record",
        tombstoneId: `1002@msgr.deleted-${i}`,
        text: "retained",
      });
    failNextWrite();
    const nextId = "7ae904ed-13de-4e26-b18f-af0ee78b880e";
    expect(
      await store.handle({
        ...record,
        messageId: "1002@msgr.new",
        media: { ...media, id: nextId },
      }),
    ).toEqual({ ok: false });
    expect(await blobs.values().next().value?.text()).toBe("hello");
    expect(blobs.size).toBe(1);
  });

  it("rejects size/MIME mismatches and missing bytes without losing the text", async () => {
    const { store, blobs } = setup();
    expect(
      await store.handle({ ...record, media: { ...media, size: 6 } }),
    ).toEqual({ ok: false });
    expect(
      await store.handle({ ...record, media: { ...media, mime: "image/png" } }),
    ).toEqual({ ok: false });
    await store.handle({ ...record, text: "caption" });
    await store.handle(revoke);
    blobs.clear();
    expect(await store.handle(lookup)).toEqual({
      ok: true,
      message: { text: "caption", savedAt: now },
    });
  });

  it("enforces per-file and total byte budgets while retaining the newest messages", () => {
    const entries = Array.from({ length: 5 }, (_, i) => ({
      ...identity,
      messageId: `1002@msgr.${i}`,
      tombstoneId: `1002@msgr.deleted-${i}`,
      savedAt: now - 20 + i,
      epoch: 0,
      media: { ...media, size: 25 * 1024 * 1024 },
    }));
    const result = normalizeUnsentMessages(
      [
        ...entries,
        { ...entries[0], media: { ...media, size: 25 * 1024 * 1024 + 1 } },
      ],
      now,
    );
    expect(result).toHaveLength(4);
    expect(result[0]?.messageId).toBe("1002@msgr.1");
  });

  it("roundtrips binary bytes and treats active document types as downloads", async () => {
    const encoded = await encodeUnsentMedia(
      { ...media, mime: "application/octet-stream", size: 3 },
      new Blob([new Uint8Array([0, 128, 255])], {
        type: "application/octet-stream",
      }),
    );
    expect(encoded.dataUrl).toBe("data:application/octet-stream;base64,AID/");
    expect([
      ...new Uint8Array(await decodeUnsentMedia(encoded).arrayBuffer()),
    ]).toEqual([0, 128, 255]);
    expect(getUnsentMediaTag("image/svg+xml")).toBe("a");
    expect(getUnsentMediaTag("text/html")).toBe("a");
    expect(getUnsentMediaTag("image/jpeg")).toBe("img");
    expect(getUnsentMediaTag("video/mp4")).toBe("video");
    expect(getUnsentMediaTag("audio/ogg")).toBe("audio");
  });
});
