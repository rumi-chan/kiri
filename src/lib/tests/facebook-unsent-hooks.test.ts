import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FacebookBridgeEvent } from "~/app/content/bridge-events";
import { createFacebookUnsentHooks } from "~/app/content/fb-unsent";

describe("Facebook unsent hooks", () => {
  let enabled: boolean;
  let cookie: string;
  let messages: Record<string, unknown>[];
  let listeners: Array<(event: MessageEvent) => void>;
  let modules: Record<string, unknown>;
  let hooks: ReturnType<typeof createFacebookUnsentHooks>;

  beforeEach(() => {
    enabled = true;
    cookie = "c_user=1001";
    messages = [];
    listeners = [];
    modules = {
      react: React,
      MAWVault: { unvault: (text: string) => text.replace("vault:", "") },
      MpsToBridgeMessageId: {
        mpsToBridgeMsgId: (thread: string, externalId: string) =>
          `${thread}.${externalId}`,
        bridgeMsgIdToMps: (id: string) => ({
          threadId: id.slice(0, id.lastIndexOf(".")),
        }),
      },
    };
    vi.stubGlobal("document", {
      get cookie() {
        return cookie;
      },
    });
    vi.stubGlobal("window", {
      require: (name: string) => modules[name],
      location: { origin: "https://www.facebook.com" },
      addEventListener: (
        _type: string,
        listener: (event: MessageEvent) => void,
      ) => listeners.push(listener),
      postMessage: (message: Record<string, unknown>) => messages.push(message),
    });
    hooks = createFacebookUnsentHooks(() => enabled);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const install = (
    name: string,
    method: string,
    original: (...args: unknown[]) => unknown,
    passes = 1,
  ) => {
    const exports: Record<string, unknown> = {};
    const factory = (
      _a: unknown,
      _b: unknown,
      _c: unknown,
      _d: unknown,
      _e: unknown,
      _f: unknown,
      target: Record<string, unknown>,
    ) => {
      target[method] = original;
      return "factory result";
    };
    const args: unknown[] = [name, [], factory, 226];
    for (let pass = 0; pass < passes; pass++) hooks.patchModules(args);
    const patched = args[2] as typeof factory;
    expect(patched(null, null, null, null, null, null, exports)).toBe(
      "factory result",
    );
    return exports[method] as (...args: unknown[]) => unknown;
  };

  it("records unvaulted E2EE text and returns the original object unchanged", () => {
    const result = {
      messageId: "1002@msgr.original",
      text: "vault:hello",
      isUnsent: false,
    };
    const build = install(
      "MAWBridgeBuildMsg",
      "buildNewAndUpdatedMessageSharedParams",
      () => result,
    );
    expect(
      build({ type_: "Text", chatJid: "1002@msgr", msgId: result.messageId }),
    ).toBe(result);
    expect(messages).toEqual([
      {
        type: FacebookBridgeEvent.UNSENT_REQUEST,
        payload: {
          kind: "record",
          accountId: "1001",
          threadJid: "1002@msgr",
          messageId: "1002@msgr.original",
          captureId: expect.any(String),
        },
      },
    ]);
    expect(JSON.stringify(messages)).not.toContain("hello");
    const payload = messages[0]?.payload as { captureId: string };
    expect(hooks.takeCapture(payload.captureId)).toMatchObject({
      kind: "record",
      text: "hello",
    });
    expect(hooks.takeCapture(payload.captureId)).toBeNull();
  });

  it("does not wrap exports twice when a factory passes through nested definitions", () => {
    const build = install(
      "MAWBridgeBuildMsg",
      "buildNewAndUpdatedMessageSharedParams",
      () => ({
        messageId: "1002@msgr.original",
        text: "hello",
        isUnsent: false,
      }),
      2,
    );
    build({ type_: "Text", chatJid: "1002@msgr" });
    expect(messages).toHaveLength(1);
  });

  it.each([
    { type_: "Text", isAuthorMe: true },
    { type_: "Text", ephemeralDurationInSec: 30 },
    { type_: "Text", ephemeralExpirationTs: 123 },
    { type_: "Text", isAdminMessage: true },
    { type_: "Image" },
  ])("does not retain ephemeral, admin or non-text messages %#", (input) => {
    const build = install(
      "MAWBridgeBuildMsg",
      "buildNewAndUpdatedMessageSharedParams",
      () => ({
        messageId: "1002@msgr.original",
        text: "hello",
        isUnsent: false,
      }),
    );
    build({ ...input, chatJid: "1002@msgr", msgId: "1002@msgr.original" });
    expect(messages).toEqual([]);
  });

  it("uses local thread and revoke.key.id even when the peer's remoteJid/fromMe differ", () => {
    const result = {
      kind: "bridgeMsg",
      value: { msgId: "1002@msgr.tombstone" },
    };
    const converter = install(
      "MpsRevokeMessageToBridgeMsg",
      "revokeMessageToBridgeMsg",
      () => result,
    );
    const capturedConverter = converter;
    expect(
      capturedConverter({
        getChatJid: () => "1002@msgr",
        getMsgId: () => "1002@msgr.tombstone",
        deserialize: () => ({
          encryptedTransportMessage: () => ({
            consumerMessage: () => ({
              payload: {
                applicationData: {
                  revoke: {
                    key: {
                      id: "original",
                      remoteJid: "1001@msgr",
                      fromMe: true,
                    },
                  },
                },
              },
            }),
          }),
        }),
      }),
    ).toBe(result);
    expect(messages[0]).toEqual({
      type: FacebookBridgeEvent.UNSENT_REQUEST,
      payload: {
        kind: "revoke",
        accountId: "1001",
        threadJid: "1002@msgr",
        messageId: "1002@msgr.tombstone",
        originalMessageId: "1002@msgr.original",
      },
    });
  });

  it("does not relabel old-document plaintext after the shared account cookie changes", () => {
    const build = install(
      "MAWBridgeBuildMsg",
      "buildNewAndUpdatedMessageSharedParams",
      () => ({
        messageId: "1002@msgr.original",
        text: "account A text",
        isUnsent: false,
      }),
    );
    cookie = "c_user=1003";
    build({ type_: "Text", chatJid: "1002@msgr" });
    expect(messages).toEqual([]);
  });

  it("does not discard captures queued behind an unrelated storage update", () => {
    const build = install(
      "MAWBridgeBuildMsg",
      "buildNewAndUpdatedMessageSharedParams",
      () => ({
        messageId: "1002@msgr.original",
        text: "queued",
        isUnsent: false,
      }),
    );
    build({ type_: "Text", chatJid: "1002@msgr" });
    const request = messages[0]?.payload as { captureId: string };
    for (const listener of listeners)
      listener({
        source: window,
        origin: window.location.origin,
        data: {
          type: FacebookBridgeEvent.UNSENT_CACHE_CHANGED,
          payload: { accountId: "1001" },
        },
      } as unknown as MessageEvent);
    expect(hooks.takeCapture(request.captureId)).toMatchObject({
      text: "queued",
    });
  });

  it("returns the original component untouched when retention is off or it renders null", () => {
    const original = React.createElement("span", null, "deleted");
    const component = install(
      "useMAWUnsendContentInSecureThread",
      "default",
      () => original,
    );
    enabled = false;
    expect(
      component({
        messageId: "1002@msgr.tombstone",
        isUnsent: true,
      }),
    ).toBe(original);
    enabled = true;
    const hidden = install(
      "useMAWUnsendContentInSecureThread",
      "default",
      () => null,
    );
    expect(
      hidden({
        messageId: "1002@msgr.tombstone",
        isUnsent: true,
      }),
    ).toBeNull();
  });

  it("preserves original errors and never calls a throwing function twice", () => {
    let calls = 0;
    const failure = new Error("suspended");
    const converter = install(
      "MpsRevokeMessageToBridgeMsg",
      "revokeMessageToBridgeMsg",
      () => {
        calls++;
        throw failure;
      },
    );
    expect(() => converter({})).toThrow(failure);
    expect(calls).toBe(1);
  });

  it("isolates observation failures and never records while disabled", () => {
    const result = {
      messageId: "1002@msgr.original",
      text: "hello",
      isUnsent: false,
    };
    const build = install(
      "MAWBridgeBuildMsg",
      "buildNewAndUpdatedMessageSharedParams",
      () => result,
    );
    enabled = false;
    expect(build({ type_: "Text", chatJid: "1002@msgr" })).toBe(result);
    enabled = true;
    modules.MAWVault = {
      unvault: () => {
        throw new Error("vault unavailable");
      },
    };
    expect(build({ type_: "Text", chatJid: "1002@msgr" })).toBe(result);
    expect(messages).toEqual([]);
  });

  it("renders escaped saved text inline with the original localized unsent label", () => {
    const component = install(
      "useMAWUnsendContentInSecureThread",
      "default",
      () => React.createElement("em", null, "Tây deleted a message"),
    );
    const payload = {
      accountId: "1001",
      threadJid: "1002@msgr",
      messageId: "1002@msgr.tombstone",
      message: {
        text: "<img src=x onerror=alert(1)>\nhello",
        savedAt: Date.now(),
      },
    };
    for (const listener of listeners)
      listener({
        source: window,
        origin: window.location.origin,
        data: { type: "KIRI_FACEBOOK_UNSENT_RESULT", payload },
      } as unknown as MessageEvent);
    const props = {
      messageId: payload.messageId,
      isUnsent: true,
    };
    expect(
      renderToStaticMarkup(component(props) as React.ReactElement),
    ).not.toContain("&lt;img");
    hooks.requestLookup(payload);
    const request = messages.at(-1)?.payload as { requestId: string };
    hooks.deliver({ ...payload, requestId: request.requestId });
    const html = renderToStaticMarkup(component(props) as React.ReactElement);
    expect(html).toContain("<em>Tây deleted a message</em>: <span");
    expect(html).toContain('data-kiri-unsent-message=""');
    expect(html).toContain("font-style:normal");
    expect(html).not.toContain("<blockquote");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
    hooks.requestLookup(payload);
    const missing = messages.at(-1)?.payload as { requestId: string };
    hooks.deliver({ ...payload, message: null, requestId: missing.requestId });
    expect(renderToStaticMarkup(component(props) as React.ReactElement)).toBe(
      "<em>Tây deleted a message</em>",
    );
    cookie = "c_user=1003";
    expect(
      renderToStaticMarkup(component(props) as React.ReactElement),
    ).not.toContain("&lt;img");
    cookie = "c_user=1001";
    enabled = false;
    hooks.refresh();
    expect(
      renderToStaticMarkup(component(props) as React.ReactElement),
    ).not.toContain("&lt;img");
  });
});
