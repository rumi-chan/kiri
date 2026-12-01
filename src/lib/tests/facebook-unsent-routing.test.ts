import { afterEach, describe, expect, it, vi } from "vitest";
import { createFacebookUnsentHandler } from "~/app/background/facebook-unsent";
import { createUnsentMessageStore } from "~/lib/facebook-unsent-messages";

const identity = {
  accountId: "1001",
  threadJid: "1002@msgr",
  messageId: "1002@msgr.original",
};
const sender = {
  url: "https://www.facebook.com/messages/",
  tab: { id: 17 },
  frameId: 0,
};
const captureId = "7ae904ed-13de-4e26-b18f-af0ee78b880f";
afterEach(() => vi.unstubAllGlobals());

const setup = () => {
  let enabled = true;
  let epoch = 0;
  let value: unknown = [];
  const delivered: unknown[] = [];
  const blobs = new Map<string, Blob>();
  const getSettings = async () => ({
    keepUnsentMessages: enabled,
    unsentMessageEpoch: epoch,
  });
  const store = createUnsentMessageStore(
    {
      getValue: async () => value,
      setValue: async (next) => {
        value = next;
      },
    },
    getSettings,
    Date.now,
    {
      get: async (id) => blobs.get(id),
      put: async (id, blob) => {
        blobs.set(id, blob);
      },
      retain: async (ids) => {
        for (const id of blobs.keys()) if (!ids.includes(id)) blobs.delete(id);
      },
    },
  );
  vi.stubGlobal("window", {
    __kiriUnsentBridge: {
      takeCapture: (id: string) =>
        id === captureId
          ? {
              ...identity,
              kind: "record",
              tombstoneId: "1002@msgr.tombstone",
              text: "private text",
            }
          : null,
      deliver: (data: unknown) => delivered.push(data),
    },
  });
  const execute = vi.fn(
    async (injection: {
      func: (...args: unknown[]) => unknown;
      args: unknown[];
    }) => [{ result: await injection.func(...injection.args) }],
  );
  vi.stubGlobal("chrome", { scripting: { executeScript: execute } });
  return {
    handle: createFacebookUnsentHandler(store, getSettings),
    store,
    execute,
    delivered,
    invalidate: () => {
      epoch++;
    },
    disable: () => {
      enabled = false;
    },
  };
};

describe("private browser message transport", () => {
  it("preserves a caption when one tab lacks bytes and lets another tab fill media without replacing text", async () => {
    const { handle, store, execute } = setup();
    let reads = 0;
    const media = {
      id: captureId,
      name: "test.txt",
      mime: "text/plain",
      size: 5,
      dataUrl: "data:text/plain;base64,aGVsbG8=",
    };
    execute.mockImplementation(async () => [
      {
        result: {
          ...identity,
          kind: "record",
          tombstoneId: "1002@msgr.tombstone",
          text: "caption",
          ...(++reads === 1 ? {} : { media }),
        },
      },
    ]);
    const request = {
      ...identity,
      kind: "record",
      tombstoneId: "1002@msgr.tombstone",
      captureId,
      mediaExpected: true,
    };
    const a = handle(request, sender);
    const b = handle(request, { ...sender, tab: { id: 18 } });
    expect(await a).toEqual({ ok: false });
    expect(await b).toEqual({ ok: true });
    expect(reads).toBe(2);
    expect(await store.hasMessage({ ...identity, mediaExpected: true })).toBe(
      true,
    );
    expect(
      await store.handle({
        ...identity,
        kind: "lookup",
        messageId: "1002@msgr.tombstone",
      }),
    ).toMatchObject({ ok: true, message: { text: "caption", media } });
  });
  it("rejects captures from before a disable/re-enable epoch change", async () => {
    const { handle, invalidate } = setup();
    invalidate();
    expect(
      await handle(
        {
          ...identity,
          kind: "record",
          tombstoneId: "1002@msgr.tombstone",
          captureId,
        },
        sender,
      ),
    ).toEqual({ ok: false });
  });
  it("looks up the tombstone mapping saved atomically with the capture", async () => {
    const { handle, delivered } = setup();
    await handle(
      {
        ...identity,
        kind: "record",
        tombstoneId: "1002@msgr.tombstone",
        captureId,
      },
      sender,
    );
    expect(
      await handle(
        {
          ...identity,
          kind: "lookup",
          messageId: "1002@msgr.tombstone",
          requestId: captureId,
        },
        sender,
      ),
    ).toEqual({ ok: true });
    expect(delivered).toEqual([
      expect.objectContaining({
        message: expect.objectContaining({ text: "private text" }),
      }),
    ]);
  });
  it("pulls captures and delivers previews through scripting while responses contain no text", async () => {
    const { handle, delivered, execute } = setup();
    expect(
      await handle(
        {
          ...identity,
          kind: "record",
          tombstoneId: "1002@msgr.tombstone",
          captureId,
        },
        sender,
      ),
    ).toEqual({ ok: true });
    const tombstone = { ...identity, messageId: "1002@msgr.tombstone" };
    expect(
      await handle(
        { ...tombstone, kind: "revoke", originalMessageId: identity.messageId },
        sender,
      ),
    ).toEqual({ ok: true });
    expect(
      await handle(
        { ...tombstone, kind: "lookup", requestId: captureId },
        sender,
      ),
    ).toEqual({ ok: true });
    expect(delivered).toEqual([
      expect.objectContaining({
        message: expect.objectContaining({ text: "private text" }),
        requestId: captureId,
      }),
    ]);
    expect(execute.mock.calls[0]?.[0]).toMatchObject({
      target: { tabId: 17, frameIds: [0] },
      world: "MAIN",
    });
  });

  it("checks real consent before reading MAIN even if the page asks to retain", async () => {
    const { handle, execute, disable } = setup();
    disable();
    expect(
      await handle(
        {
          ...identity,
          kind: "record",
          tombstoneId: "1002@msgr.tombstone",
          captureId,
        },
        sender,
      ),
    ).toEqual({ ok: false });
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects arbitrary plaintext, wrong origins, wrong handles and mismatched identities", async () => {
    const { handle, delivered } = setup();
    expect(
      await handle(
        {
          ...identity,
          kind: "record",
          tombstoneId: "1002@msgr.tombstone",
          text: "injected",
        },
        sender,
      ),
    ).toEqual({ ok: false });
    expect(
      await handle(
        {
          ...identity,
          kind: "record",
          tombstoneId: "1002@msgr.tombstone",
          captureId,
        },
        { ...sender, url: "https://attacker.example" },
      ),
    ).toEqual({ ok: false });
    expect(
      await handle(
        { ...identity, accountId: "1003", kind: "record", captureId },
        sender,
      ),
    ).toEqual({ ok: false });
    expect(
      await handle(
        {
          ...identity,
          kind: "record",
          tombstoneId: "1002@msgr.tombstone",
          captureId: "7ae904ed-13de-4e26-b18f-af0ee78b880e",
        },
        sender,
      ),
    ).toEqual({ ok: false });
    expect(delivered).toEqual([]);
  });
});
