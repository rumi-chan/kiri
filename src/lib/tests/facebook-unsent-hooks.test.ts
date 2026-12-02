import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFacebookUnsentHooks } from "~/app/content/fb-unsent";

describe("Facebook unsent hooks", () => {
  let enabled: boolean;
  let cookie: string;
  let messages: Record<string, unknown>[];
  let listeners: Array<(event: MessageEvent) => void>;
  let modules: Record<string, unknown>;
  let hooks: ReturnType<typeof createFacebookUnsentHooks>;

  beforeEach(() => {
    vi.useFakeTimers();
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
      setTimeout,
      clearTimeout,
      addEventListener: (
        _type: string,
        listener: (event: MessageEvent) => void,
      ) => listeners.push(listener),
      postMessage: (message: Record<string, unknown>) => messages.push(message),
    });
    hooks = createFacebookUnsentHooks(() => enabled);
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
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

  const prepareDeletion = (passes = 1, fail = false) => {
    let present = true;
    modules.I64 = { to_string: String, to_float: Number };
    modules.ReQL = {
      fromTableAscending: () => ({ getKeyRange: () => [] }),
      toArrayAsync: async () => [],
    };
    const tx = {
      messages: {
        index: () => ({
          get: async () =>
            present
              ? {
                  messageId: "1002@msgr.original",
                  senderId: "1002",
                  text: "vault:hello",
                  threadKey: 2,
                }
              : null,
        }),
      },
      attachments: {},
    };
    const remove = install(
      "MAWBridgeDeleteMessagesHandler",
      "call",
      () => {
        if (fail) return Promise.reject(new Error("native delete failed"));
        present = false;
        return Promise.resolve("deleted");
      },
      passes,
    );
    const revoke = install(
      "MpsRevokeMessageToBridgeMsg",
      "revokeMessageToBridgeMsg",
      () => "native",
    );
    const wrapper = {
      getChatJid: () => "1002@msgr",
      getMsgId: () => "1002@msgr.tombstone",
      deserialize: () => ({
        encryptedTransportMessage: () => ({
          consumerMessage: () => ({
            payload: {
              applicationData: { revoke: { key: { id: "original" } } },
            },
          }),
        }),
      }),
    };
    return {
      remove: () =>
        remove(tx, {
          threadJid: "1002@msgr",
          messages: [{ msgId: "1002@msgr.original" }],
        }),
      revoke: () => revoke(wrapper),
    };
  };

  it("renders a regular group tombstone inline without depending on secure-thread IDs", () => {
    modules.I64 = { to_string: String };
    const Bubble = ({
      children,
    }: { children?: React.ReactNode; isOutgoing?: boolean }) =>
      React.createElement("div", { "data-native-bubble": "" }, children);
    modules["MWV2TombstonedMessage.react"] = { default: Bubble };
    const Incoming = (_props: { message: unknown }) => {
      const [label] = React.useState("Test User deleted a message");
      return React.createElement(
        Bubble,
        { isOutgoing: false },
        React.createElement("em", null, label),
      );
    };
    const message = {
      threadKey: "9001",
      messageId: "mid.original",
      isUnsent: true,
    };
    const original = React.createElement(
      React.Fragment,
      null,
      React.createElement(Incoming, {
        message,
        key: "incoming",
      }),
      React.createElement(
        "span",
        { "data-native-action": "", key: "action" },
        "Details",
      ),
    );
    const component = install(
      "MWV2ChatUnsentMessage.react",
      "MWV2ChatUnsentMessage",
      () => original,
    );
    const identity = {
      accountId: "1001",
      threadJid: "ls:9001",
      messageId: "ls:9001.mid.original",
    };
    hooks.requestLookup(identity);
    const request = messages.at(-1)?.payload as { requestId: string };
    hooks.deliver({
      ...identity,
      requestId: request.requestId,
      message: { text: "<saved group text>", savedAt: Date.now() },
    });
    const props = {
      isSecureMessage: false,
      outgoing: false,
      message,
    };
    const html = renderToStaticMarkup(component(props) as React.ReactElement);
    expect(html).toContain("<em>Test User deleted a message</em>: <span");
    expect(html).toContain("&lt;saved group text&gt;");
    expect(html.indexOf("&lt;saved group text&gt;")).toBeLessThan(
      html.indexOf("</div>"),
    );
    expect(html.indexOf("data-native-action")).toBeGreaterThan(
      html.indexOf("</div>"),
    );
    expect(component({ ...props, outgoing: true })).toBe(original);
    expect(component({ ...props, isSecureMessage: true })).toBe(original);
  });

  it("attaches LightSpeed subscriptions when its singleton module is defined later", async () => {
    const subscribe = vi.fn(() => () => {});
    const db = {
      tables: { messages: { subscribe }, attachments: { subscribe } },
      subscribeToCommit: subscribe,
    };
    const exported = {};
    const define: unknown[] = [
      "LSDatabaseSingleton",
      [],
      (
        _a: unknown,
        _b: unknown,
        _c: unknown,
        _d: unknown,
        _e: unknown,
        _f: unknown,
        target: Record<string, unknown>,
      ) => {
        target.LSDatabaseSingleton = Promise.resolve(db);
      },
    ];
    hooks.patchModules(define);
    (define[2] as (...args: unknown[]) => void)(
      null,
      null,
      null,
      null,
      null,
      null,
      exported,
    );
    await Promise.resolve();
    expect(subscribe).toHaveBeenCalledTimes(3);
    enabled = false;
    hooks.refresh();
  });

  it.each(["Text", "Image", "Video", "Ptt", "DocumentFile"])(
    "does no copying on normal %s receipt",
    (type_) => {
      const read = vi.fn();
      modules.MAWBridgeSendAndReceive = { sendAndReceive: read };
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
      expect(build({ type_, chatJid: "1002@msgr", isAuthorMe: false })).toBe(
        result,
      );
      expect(messages).toEqual([]);
      expect(read).not.toHaveBeenCalled();
    },
  );
  it("snapshots before native deletion and publishes only after matching revoke, without plaintext on the bus", async () => {
    const action = prepareDeletion();
    await expect(action.remove()).resolves.toBe("deleted");
    expect(messages).toEqual([]);
    action.revoke();
    expect(messages).toHaveLength(1);
    expect(JSON.stringify(messages)).not.toContain("hello");
    const request = messages[0]?.payload as { captureId: string };
    await expect(hooks.takeCapture(request.captureId)).resolves.toMatchObject({
      kind: "record",
      text: "hello",
      tombstoneId: "1002@msgr.tombstone",
      epoch: 0,
    });
    await expect(hooks.takeCapture(request.captureId)).resolves.toBeNull();
  });
  it("does not wrap native deletion twice", async () => {
    const action = prepareDeletion(2);
    await action.remove();
    action.revoke();
    expect(messages).toHaveLength(1);
  });
  it("preserves lazy handles across cache notifications but invalidates them on account change", async () => {
    const action = prepareDeletion();
    await action.remove();
    action.revoke();
    const request = messages[0]?.payload as { captureId: string };
    hooks.refresh();
    await expect(hooks.takeCapture(request.captureId)).resolves.toMatchObject({
      text: "hello",
    });
    const other = prepareDeletion();
    await other.remove();
    other.revoke();
    const pending = messages.at(-1)?.payload as { captureId: string };
    cookie = "c_user=1003";
    await expect(hooks.takeCapture(pending.captureId)).resolves.toBeNull();
  });
  it("always invokes the native delete once even if observation throws", async () => {
    const action = prepareDeletion();
    modules.ReQL = {
      fromTableAscending: () => {
        throw Error("observer failed");
      },
      toArrayAsync: async () => [],
    };
    await expect(action.remove()).resolves.toBe("deleted");
    action.revoke();
    expect(messages).toEqual([]);
  });
  it("propagates native deletion failures without retrying it", async () => {
    const native = vi.fn().mockRejectedValue(new Error("native delete failed"));
    const remove = install("MAWBridgeDeleteMessagesHandler", "call", native);
    await expect(remove({}, {})).rejects.toThrow("native delete failed");
    expect(native).toHaveBeenCalledTimes(1);
  });
  it("does not publish a valid snapshot when native deletion fails, even if revoke arrived first", async () => {
    const action = prepareDeletion(1, true);
    action.revoke();
    await expect(action.remove()).rejects.toThrow("native delete failed");
    expect(messages).toEqual([]);
    action.revoke();
    expect(messages).toEqual([]);
  });
  it("expires lazy captures in an idle tab", async () => {
    const action = prepareDeletion();
    await action.remove();
    action.revoke();
    const request = messages[0]?.payload as { captureId: string };
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(60_001);
    expect(vi.getTimerCount()).toBe(0);
    await expect(hooks.takeCapture(request.captureId)).resolves.toBeNull();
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
      () => React.createElement("em", null, "Test User deleted a message"),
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
    expect(html).toContain("<em>Test User deleted a message</em>: <span");
    expect(html).toContain('data-kiri-unsent-message=""');
    expect(html).toContain("font-style:normal");
    expect(html).not.toContain("<blockquote");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
    hooks.requestLookup(payload);
    const missing = messages.at(-1)?.payload as { requestId: string };
    hooks.deliver({ ...payload, message: null, requestId: missing.requestId });
    expect(renderToStaticMarkup(component(props) as React.ReactElement)).toBe(
      "<em>Test User deleted a message</em>",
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

  it("invalidates already-mounted previews when the account cookie changes in an idle tab", async () => {
    let poll = () => {};
    const cleanups: Array<() => void> = [];
    const updates: unknown[] = [];
    Object.assign(window, {
      setInterval: (callback: () => void) => {
        poll = callback;
        return 1;
      },
      clearInterval: () => {},
    });
    modules.react = {
      ...React,
      useState: (initial: unknown) => [
        typeof initial === "function" ? initial() : initial,
        (value: unknown) => updates.push(value),
      ],
      useEffect: (effect: () => unknown) => {
        const cleanup = effect();
        if (typeof cleanup === "function") cleanups.push(cleanup as () => void);
      },
    };
    const identity = {
      accountId: "1001",
      threadJid: "1002@msgr",
      messageId: "1002@msgr.tombstone",
    };
    hooks.requestLookup(identity);
    const requestId = (messages.at(-1)?.payload as { requestId: string })
      .requestId;
    hooks.deliver({
      ...identity,
      requestId,
      message: { text: "private", savedAt: Date.now() },
    });
    const label = install(
      "useMAWUnsendContentInSecureThread",
      "default",
      () => "deleted",
    );
    const element = label({
      messageId: identity.messageId,
      isUnsent: true,
    }) as React.ReactElement;
    (element.type as (props: unknown) => unknown)(element.props);
    cookie = "c_user=1003";
    poll();
    await Promise.resolve();
    expect(updates.at(-1)).toBeNull();
    for (const cleanup of cleanups) cleanup();
  });
});
