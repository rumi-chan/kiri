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
  let value: unknown = [];
  const delivered: unknown[] = [];
  const getSettings = async () => ({
    keepUnsentMessages: enabled,
    unsentMessageEpoch: 0,
  });
  const store = createUnsentMessageStore(
    {
      getValue: async () => value,
      setValue: async (next) => {
        value = next;
      },
    },
    getSettings,
  );
  vi.stubGlobal("window", {
    __kiriUnsentBridge: {
      takeCapture: (id: string) =>
        id === captureId
          ? { ...identity, kind: "record", text: "private text" }
          : null,
      deliver: (data: unknown) => delivered.push(data),
      resolveRevoke: async () => ({
        ...identity,
        kind: "revoke",
        messageId: "1002@msgr.tombstone",
        originalMessageId: identity.messageId,
      }),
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
    disable: () => {
      enabled = false;
    },
  };
};

describe("private browser message transport", () => {
  it("resolves a missing live-native mapping from the tombstone before looking up saved text", async () => {
    const { handle, delivered } = setup();
    await handle({ ...identity, kind: "record", captureId }, sender);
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
      await handle({ ...identity, kind: "record", captureId }, sender),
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
      await handle({ ...identity, kind: "record", captureId }, sender),
    ).toEqual({ ok: false });
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects arbitrary plaintext, wrong origins, wrong handles and mismatched identities", async () => {
    const { handle, delivered } = setup();
    expect(
      await handle({ ...identity, kind: "record", text: "injected" }, sender),
    ).toEqual({ ok: false });
    expect(
      await handle(
        { ...identity, kind: "record", captureId },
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
          captureId: "7ae904ed-13de-4e26-b18f-af0ee78b880e",
        },
        sender,
      ),
    ).toEqual({ ok: false });
    expect(delivered).toEqual([]);
  });
});
