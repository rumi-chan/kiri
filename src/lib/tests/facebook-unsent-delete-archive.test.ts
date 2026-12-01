import { describe, expect, it } from "vitest";
import {
  createUnsentMessageStore,
  normalizeUnsentMessages,
} from "~/lib/facebook-unsent-messages";
const now = 1_800_000_000_000;
const identity = {
  accountId: "1001",
  threadJid: "1002@msgr",
  messageId: "1002@msgr.original",
};
describe("unsent-only archive", () => {
  it("prunes ordinary copies and orphaned Blob references on background startup", async () => {
    const media = {
      id: "7ae904ed-13de-4e26-b18f-af0ee78b880f",
      name: "x",
      mime: "text/plain",
      size: 5,
    };
    const saved = {
      ...identity,
      tombstoneId: "1002@msgr.deleted",
      savedAt: now,
      epoch: 0,
      media,
    };
    let rows: unknown = [
      { ...identity, savedAt: now, text: "ordinary" },
      saved,
    ];
    let retained: string[] = [];
    const store = createUnsentMessageStore(
      {
        getValue: async () => rows,
        setValue: async (next) => {
          rows = next;
        },
      },
      async () => ({ keepUnsentMessages: true, unsentMessageEpoch: 0 }),
      () => now,
      {
        get: async () => undefined,
        put: async () => {},
        retain: async (ids) => {
          retained = ids;
        },
      },
    );
    await store.prune();
    expect(rows).toEqual([saved]);
    expect(retained).toEqual([
      JSON.stringify([
        identity.accountId,
        identity.threadJid,
        identity.messageId,
        media.id,
      ]),
    ]);
  });
  it("rejects ordinary records and saves the original/tombstone mapping in the same write", async () => {
    let rows: unknown = [];
    const store = createUnsentMessageStore(
      {
        getValue: async () => rows,
        setValue: async (value) => {
          rows = value;
        },
      },
      async () => ({ keepUnsentMessages: true, unsentMessageEpoch: 0 }),
      () => now,
    );
    expect(
      await store.handle({ ...identity, kind: "record", text: "not revoked" }),
    ).toEqual({ ok: false });
    expect(rows).toEqual([]);
    expect(
      await store.handle({
        ...identity,
        kind: "record",
        text: "revoked",
        tombstoneId: "1002@msgr.deleted",
      }),
    ).toEqual({ ok: true, message: null });
    expect(
      await store.handle({
        ...identity,
        kind: "lookup",
        messageId: "1002@msgr.deleted",
      }),
    ).toEqual({ ok: true, message: { text: "revoked", savedAt: now } });
    expect(await store.hasMessage(identity)).toBe(true);
  });
  it("migrates only confirmed unsent records and does not let normal messages consume archive slots", () => {
    const old = Array.from({ length: 250 }, (_, i) => ({
      ...identity,
      messageId: `1002@msgr.${i}`,
      text: "ordinary",
      savedAt: now,
      epoch: 0,
    }));
    expect(
      normalizeUnsentMessages(
        [...old, { ...old[0], text: "kept", tombstoneId: "1002@msgr.deleted" }],
        now,
      ),
    ).toEqual([{ ...old[0], text: "kept", tombstoneId: "1002@msgr.deleted" }]);
  });
});
