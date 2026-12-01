import { describe, expect, it } from "vitest";

import {
  createUnsentMessageStore,
  normalizeUnsentMessages,
  unsentMessageRequestSchema,
  updateUnsentMessages,
} from "~/lib/facebook-unsent-messages";

const now = 1_800_000_000_000;
const record = {
  kind: "record" as const,
  accountId: "1001",
  threadJid: "1002@msgr",
  messageId: "1002@msgr.original",
  tombstoneId: "1002@msgr.tombstone",
  text: "hello\n<script>literal text</script>",
};
const revoke = {
  kind: "revoke" as const,
  accountId: "1001",
  threadJid: "1002@msgr",
  messageId: "1002@msgr.tombstone",
  originalMessageId: "1002@msgr.original",
};
const lookup = {
  kind: "lookup" as const,
  accountId: "1001",
  threadJid: "1002@msgr",
  messageId: "1002@msgr.tombstone",
};

describe("unsent message cache", () => {
  it("stores text and tombstone together", () => {
    const saved = updateUnsentMessages([], record, now);
    expect(updateUnsentMessages(saved, revoke, now + 1)).toEqual([
      {
        accountId: "1001",
        threadJid: "1002@msgr",
        messageId: "1002@msgr.original",
        text: "hello\n<script>literal text</script>",
        tombstoneId: "1002@msgr.tombstone",
        savedAt: now,
        epoch: 0,
      },
    ]);
  });

  it("ignores standalone revoke without creating a placeholder", () => {
    const linked = updateUnsentMessages([], revoke, now);
    const saved = updateUnsentMessages(linked, record, now + 1);
    expect(saved[0]).toMatchObject({
      text: record.text,
      tombstoneId: "1002@msgr.tombstone",
    });
  });

  it("does not mix accounts or threads and freezes the captured text", () => {
    let saved = updateUnsentMessages([], record, now);
    saved = updateUnsentMessages(saved, { ...record, text: "edited" }, now + 1);
    saved = updateUnsentMessages(saved, revoke, now + 2);
    saved = updateUnsentMessages(
      saved,
      { ...record, text: "stale history" },
      now + 3,
    );
    saved = updateUnsentMessages(
      saved,
      { ...record, accountId: "1003" },
      now + 4,
    );
    expect(saved.find((message) => message.accountId === "1001")?.text).toBe(
      record.text,
    );
    expect(
      saved.find((message) => message.accountId === "1003")?.tombstoneId,
    ).toBe(record.tombstoneId);
    expect(
      unsentMessageRequestSchema.safeParse({
        ...revoke,
        threadJid: "other@msgr",
      }).success,
    ).toBe(false);
  });

  it("expires at seven days, drops malformed/future data and retains at most 200 entries", () => {
    const saved = Array.from({ length: 205 }, (_, index) => ({
      accountId: "1001",
      threadJid: "1002@msgr",
      messageId: `1002@msgr.${index}`,
      tombstoneId: `1002@msgr.deleted-${index}`,
      text: "saved",
      savedAt: now - 205 + index,
    }));
    const normalized = normalizeUnsentMessages(
      [
        ...saved,
        { ...saved[0], savedAt: now - 7 * 24 * 60 * 60 * 1000 },
        { ...saved[0], savedAt: now + 1 },
        { ...saved[0], text: "x".repeat(10_001) },
        null,
      ],
      now,
    );
    expect(normalized).toHaveLength(200);
    expect(normalized[0]?.messageId).toBe("1002@msgr.5");
    expect(normalized.at(-1)?.messageId).toBe("1002@msgr.204");
  });

  it.each([
    { ...record, accountId: "" },
    { ...record, text: "x".repeat(10_001) },
    { ...record, messageId: "another-thread.original" },
    { ...revoke, originalMessageId: "other@msgr.original" },
  ])("rejects invalid page requests %#", (request) => {
    expect(unsentMessageRequestSchema.safeParse(request).success).toBe(false);
  });
});

describe("unsent message storage", () => {
  const setup = () => {
    let value: unknown = [];
    let enabled = true;
    const store = createUnsentMessageStore(
      {
        getValue: async () => value,
        setValue: async (next) => {
          value = next;
        },
      },
      async () => ({ keepUnsentMessages: enabled, unsentMessageEpoch: 0 }),
      () => now,
    );
    return {
      store,
      value: () => value,
      disable: () => {
        enabled = false;
      },
    };
  };

  it("serializes concurrent events and returns only the requested tombstone", async () => {
    const { store } = setup();
    await Promise.all([store.handle(record), store.handle(revoke)]);
    expect(await store.handle(lookup)).toEqual({
      ok: true,
      message: { text: record.text, savedAt: now },
    });
    expect(await store.handle({ ...lookup, accountId: "1003" })).toEqual({
      ok: true,
      message: null,
    });
    expect(
      await store.handle({ ...lookup, messageId: record.messageId }),
    ).toEqual({ ok: true, message: null });
  });

  it("checks persisted opt-in, clears disabled storage and rejects invalid requests", async () => {
    const { store, disable, value } = setup();
    await store.handle(record);
    disable();
    expect(await store.handle(revoke)).toEqual({ ok: false });
    expect(value()).toEqual([]);
    expect(await store.handle({ ...record, accountId: false })).toEqual({
      ok: false,
    });
  });

  it("cannot reuse old data after disabling even when physical purge fails", async () => {
    let value: unknown = [];
    let fail = false;
    let epoch = 0;
    const store = createUnsentMessageStore(
      {
        getValue: async () => value,
        setValue: async (next) => {
          if (fail) throw new Error("disk unavailable");
          value = next;
        },
      },
      async () => ({ keepUnsentMessages: true, unsentMessageEpoch: epoch }),
      () => now,
    );
    await store.handle(record);
    await store.handle(revoke);
    fail = true;
    epoch = 1;
    await expect(store.clear()).rejects.toThrow("disk unavailable");
    expect(await store.handle(lookup)).toEqual({ ok: false });
    fail = false;
    expect(await store.handle(lookup)).toEqual({ ok: true, message: null });
    expect(value).toEqual([]);
  });

  it("recovers the queue after a storage failure", async () => {
    let writes = 0;
    let value: unknown = [];
    const store = createUnsentMessageStore(
      {
        getValue: async () => value,
        setValue: async (next) => {
          if (++writes === 1) throw new Error("disk full");
          value = next;
        },
      },
      async () => ({ keepUnsentMessages: true, unsentMessageEpoch: 0 }),
      () => now,
    );
    expect(await store.handle(record)).toEqual({ ok: false });
    expect(await store.handle(record)).toEqual({ ok: true, message: null });
    expect(Array.isArray(value) && value.length).toBe(1);
  });
});
