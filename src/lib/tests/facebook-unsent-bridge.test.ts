import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const boundary = vi.hoisted(() => ({
  send: vi.fn(),
  settings: { getValue: vi.fn(), watch: vi.fn() },
  cache: { watch: vi.fn() },
}));
vi.mock("~/lib/messaging", () => ({ sendMessage: boundary.send }));
vi.mock("~/lib/storage-items", async () => {
  const settings = await import("~/lib/settings");
  return {
    ...settings,
    StorageKey: {
      FACEBOOK_SETTINGS: "settings",
      FACEBOOK_UNSENT_MESSAGES: "cache",
    },
    getStorage: (key: string) =>
      key === "settings" ? boundary.settings : boundary.cache,
  };
});

import { FacebookBridgeEvent } from "~/app/content/bridge-events";
import { startFacebookIsolatedWorld } from "~/app/content/fb-isolated";

describe("unsent-message isolated bridge", () => {
  let receive: (event: MessageEvent) => void;
  let changeSettings: (value: { keepUnsentMessages: boolean }) => void;
  let cookie: string;
  let posted: Record<string, unknown>[];
  let dispose: () => void;

  beforeEach(async () => {
    vi.clearAllMocks();
    cookie = "c_user=1001";
    posted = [];
    boundary.settings.getValue.mockResolvedValue({ keepUnsentMessages: true });
    boundary.settings.watch.mockImplementation((listener) => {
      changeSettings = listener;
      return vi.fn();
    });
    boundary.cache.watch.mockReturnValue(vi.fn());
    boundary.send.mockResolvedValue({
      ok: true,
      message: { text: "saved", savedAt: Date.now() },
    });
    vi.stubGlobal("document", {
      get cookie() {
        return cookie;
      },
    });
    vi.stubGlobal("window", {
      location: { origin: "https://www.facebook.com" },
      addEventListener: (_type: string, listener: typeof receive) => {
        receive = listener;
      },
      removeEventListener: vi.fn(),
      postMessage: (message: Record<string, unknown>) => posted.push(message),
    });
    dispose = startFacebookIsolatedWorld();
    await Promise.resolve();
  });
  afterEach(() => {
    dispose();
    vi.unstubAllGlobals();
  });

  const emit = (accountId = "1001", origin = "https://www.facebook.com") =>
    receive({
      source: window,
      origin,
      data: {
        type: FacebookBridgeEvent.UNSENT_REQUEST,
        payload: {
          kind: "lookup",
          accountId,
          threadJid: "1002@msgr",
          messageId: "1002@msgr.tombstone",
          requestId: "7ae904ed-13de-4e26-b18f-af0ee78b880f",
        },
      },
    } as unknown as MessageEvent);

  it("forwards only metadata and never publishes a plaintext response", async () => {
    emit();
    await Promise.resolve();
    expect(boundary.send).toHaveBeenCalledWith(
      "facebook-unsent-message",
      expect.objectContaining({
        accountId: "1001",
        messageId: "1002@msgr.tombstone",
      }),
    );
    expect(JSON.stringify(posted)).not.toContain("saved");
    expect(
      posted.some((message) => message.type === "KIRI_FACEBOOK_UNSENT_RESULT"),
    ).toBe(false);
  });

  it("rejects another account, another origin and disabled retention", () => {
    emit("1003");
    emit("1001", "https://attacker.example");
    changeSettings({ keepUnsentMessages: false });
    emit();
    expect(boundary.send).not.toHaveBeenCalled();
  });

  it.each(["disable", "account", "dispose"])(
    "discards an in-flight response after %s",
    async (change) => {
      let resolve: (response: unknown) => void = () => undefined;
      boundary.send.mockImplementation(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      emit();
      if (change === "disable") changeSettings({ keepUnsentMessages: false });
      if (change === "account") cookie = "c_user=1003";
      if (change === "dispose") dispose();
      resolve({ ok: true, message: { text: "saved", savedAt: Date.now() } });
      await Promise.resolve();
      await Promise.resolve();
      expect(
        posted.some(
          (message) => message.type === "KIRI_FACEBOOK_UNSENT_RESULT",
        ),
      ).toBe(false);
    },
  );
});
