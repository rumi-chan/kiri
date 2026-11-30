import {
  UNSENT_MESSAGE_LIMIT,
  UNSENT_MESSAGE_MAX_AGE,
  type UnsentMessageRequest,
  type UnsentMessageResult,
  type UnsentPageRequest,
  getFacebookAccountId,
  unsentMessageDeliverySchema,
  unsentMessageRequestSchema,
  unsentPageRequestSchema,
} from "~/lib/facebook-unsent-messages";
import { facebookUnsentCacheChangedMessageSchema } from "./bridge-contracts";
import { FacebookBridgeEvent } from "./bridge-events";
import {
  type AnyFunction,
  applyArgsWrapper,
  getReactModule,
  getRequire,
  isFunction,
  isRecord,
} from "./hijack-core";

type MessageIdentity = Pick<
  UnsentMessageResult,
  "accountId" | "threadJid" | "messageId"
>;
type Preview = UnsentMessageResult["message"];

declare global {
  interface Window {
    __kiriUnsentBridge?: {
      takeCapture: (captureId: string) => UnsentMessageRequest | null;
      deliver: (value: unknown) => void;
      resolveRevoke: (value: unknown) => Promise<UnsentMessageRequest | null>;
    };
  }
}

export const createFacebookUnsentHooks = (isEnabled: () => boolean) => {
  const documentAccountId = getFacebookAccountId(document.cookie);
  let accountChanged = false;
  const previews = new Map<string, Preview>();
  const captures = new Map<
    string,
    { request: UnsentMessageRequest; expiresAt: number }
  >();
  const pending = new Map<string, string>();
  const listeners = new Set<(reload: boolean) => void>();
  const keyOf = (identity: MessageIdentity) =>
    `${identity.accountId}\0${identity.threadJid}\0${identity.messageId}`;
  const isCurrent = (accountId: string) => {
    if (getFacebookAccountId(document.cookie) !== documentAccountId)
      accountChanged = true;
    return !accountChanged && isEnabled() && accountId === documentAccountId;
  };
  const notify = (reload: boolean) => {
    for (const listener of listeners) listener(reload);
  };
  const refresh = () => {
    previews.clear();
    if (!isEnabled()) captures.clear();
    pending.clear();
    notify(true);
  };
  const publish = (request: UnsentPageRequest) => {
    if (!isCurrent(request.accountId)) return;
    const parsed = unsentPageRequestSchema.safeParse(request);
    if (parsed.success) {
      window.postMessage(
        { type: FacebookBridgeEvent.UNSENT_REQUEST, payload: parsed.data },
        window.location.origin,
      );
    }
  };
  const requestLookup = (identity: MessageIdentity) => {
    if (!isCurrent(identity.accountId)) return;
    const requestId = crypto.randomUUID();
    pending.set(keyOf(identity), requestId);
    if (pending.size > UNSENT_MESSAGE_LIMIT) {
      const oldest = pending.keys().next().value;
      if (oldest !== undefined) pending.delete(oldest);
    }
    publish({
      accountId: identity.accountId,
      threadJid: identity.threadJid,
      messageId: identity.messageId,
      kind: "lookup",
      requestId,
    });
  };
  const takeCapture = (captureId: string) => {
    const captured = captures.get(captureId);
    captures.delete(captureId);
    return captured &&
      captured.expiresAt > Date.now() &&
      isCurrent(captured.request.accountId)
      ? captured.request
      : null;
  };
  const deliver = (value: unknown) => {
    const parsed = unsentMessageDeliverySchema.safeParse(value);
    if (!parsed.success || !isCurrent(parsed.data.accountId)) return;
    const payload = parsed.data;
    const key = keyOf(payload);
    if (pending.get(key) !== payload.requestId) return;
    pending.delete(key);
    previews.set(key, payload.message);
    if (previews.size > UNSENT_MESSAGE_LIMIT) {
      const oldest = previews.keys().next().value;
      if (oldest !== undefined) previews.delete(oldest);
    }
    notify(false);
  };
  Object.defineProperty(window, "__kiriUnsentBridge", {
    value: Object.freeze({
      takeCapture,
      deliver,
      resolveRevoke: (value: unknown) => resolveRevoke(value),
    }),
    configurable: false,
    writable: false,
  });
  const read = (identity: MessageIdentity): Preview => {
    if (!isCurrent(identity.accountId)) return null;
    const saved = previews.get(keyOf(identity));
    return saved &&
      saved.savedAt <= Date.now() &&
      saved.savedAt > Date.now() - UNSENT_MESSAGE_MAX_AGE
      ? saved
      : null;
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin)
      return;
    const changed = facebookUnsentCacheChangedMessageSchema.safeParse(
      event.data,
    );
    if (changed.success && isCurrent(changed.data.payload.accountId)) {
      refresh();
      return;
    }
  });

  const RetainedText = (identity: MessageIdentity & { label: unknown }) => {
    const React = getReactModule();
    if (!React) return null;
    const [saved, setSaved] = React.useState<Preview>(() => read(identity));
    const key = keyOf(identity);
    React.useEffect(() => {
      const update = (reload: boolean) => {
        setSaved(read(identity));
        if (reload) requestLookup(identity);
      };
      listeners.add(update);
      update(true);
      return () => {
        listeners.delete(update);
      };
    }, [key]);
    React.useEffect(() => {
      if (!saved) return;
      const timeout = window.setTimeout(
        () => {
          previews.delete(key);
          setSaved(null);
        },
        Math.max(0, saved.savedAt + UNSENT_MESSAGE_MAX_AGE - Date.now()),
      );
      return () => window.clearTimeout(timeout);
    }, [key, saved?.savedAt]);
    if (!saved || !isCurrent(identity.accountId)) return identity.label;
    return React.createElement(
      React.Fragment,
      null,
      identity.label,
      ": ",
      React.createElement(
        "span",
        {
          "data-kiri-unsent-message": "",
          style: {
            fontStyle: "normal",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          },
        },
        saved.text,
      ),
    );
  };

  const capture = (args: unknown[], result: unknown) => {
    const input = args[0];
    if (!isRecord(input) || !isRecord(result) || !isEnabled()) return result;
    if (
      input.type_ !== "Text" ||
      input.isAdminMessage === true ||
      input.isAuthorMe === true ||
      result.isUnsent === true ||
      input.isExpiredMsg === true ||
      input.isVisibilityPlaceholder === true ||
      (typeof input.ephemeralDurationInSec === "number" &&
        input.ephemeralDurationInSec > 0) ||
      input.ephemeralExpirationTs != null ||
      typeof input.chatJid !== "string" ||
      typeof result.messageId !== "string" ||
      typeof result.text !== "string"
    )
      return result;
    const accountId = documentAccountId;
    const vault = getRequire()?.("MAWVault");
    if (
      !accountId ||
      !isCurrent(accountId) ||
      !isRecord(vault) ||
      !isFunction(vault.unvault)
    )
      return result;
    const text = vault.unvault(result.text);
    if (typeof text === "string") {
      const parsed = unsentMessageRequestSchema.safeParse({
        kind: "record",
        accountId,
        threadJid: input.chatJid,
        messageId: result.messageId,
        text,
      });
      if (parsed.success && parsed.data.kind === "record") {
        for (const [id, captured] of captures) {
          if (captured.expiresAt <= Date.now()) captures.delete(id);
        }
        const captureId = crypto.randomUUID();
        captures.set(captureId, {
          request: parsed.data,
          expiresAt: Date.now() + 30_000,
        });
        if (captures.size > UNSENT_MESSAGE_LIMIT) {
          const oldest = captures.keys().next().value;
          if (oldest !== undefined) captures.delete(oldest);
        }
        publish({
          kind: "record",
          accountId,
          threadJid: input.chatJid,
          messageId: result.messageId,
          captureId,
        });
      }
    }
    return result;
  };

  const getRevokeRequest = (
    wrapper: unknown,
  ): Extract<UnsentMessageRequest, { kind: "revoke" }> | null => {
    if (
      !isEnabled() ||
      !isRecord(wrapper) ||
      !isFunction(wrapper.deserialize) ||
      !isFunction(wrapper.getChatJid) ||
      !isFunction(wrapper.getMsgId)
    )
      return null;
    const decoded = wrapper.deserialize();
    if (!isRecord(decoded) || !isFunction(decoded.encryptedTransportMessage))
      return null;
    const transport = decoded.encryptedTransportMessage();
    if (!isRecord(transport) || !isFunction(transport.consumerMessage))
      return null;
    const consumer = transport.consumerMessage();
    const payload = isRecord(consumer) ? consumer.payload : undefined;
    const application = isRecord(payload) ? payload.applicationData : undefined;
    const revoke = isRecord(application) ? application.revoke : undefined;
    const key = isRecord(revoke) ? revoke.key : undefined;
    const ids = getRequire()?.("MpsToBridgeMessageId");
    const accountId = documentAccountId;
    if (
      !accountId ||
      !isRecord(key) ||
      typeof key.id !== "string" ||
      !isRecord(ids) ||
      !isFunction(ids.mpsToBridgeMsgId)
    )
      return null;
    const threadJid = wrapper.getChatJid();
    const messageId = wrapper.getMsgId();
    if (typeof threadJid !== "string" || typeof messageId !== "string")
      return null;
    const originalMessageId = ids.mpsToBridgeMsgId(threadJid, key.id);
    if (typeof originalMessageId === "string") {
      const request = unsentMessageRequestSchema.safeParse({
        kind: "revoke",
        accountId,
        threadJid,
        messageId,
        originalMessageId,
      });
      if (request.success && request.data.kind === "revoke")
        return request.data;
    }
    return null;
  };

  const linkRevoke = (args: unknown[], result: unknown) => {
    const request = getRevokeRequest(args[0]);
    if (request) publish(request);
    return result;
  };

  const resolveRevoke = async (value: unknown) => {
    const parsed = unsentPageRequestSchema.safeParse(value);
    if (!parsed.success || parsed.data.kind !== "lookup") return null;
    const identity = parsed.data;
    const isPending = () =>
      isCurrent(identity.accountId) &&
      pending.get(keyOf(identity)) === identity.requestId;
    if (!isPending()) return null;
    try {
      const ids = getRequire()?.("MpsToBridgeMessageId");
      const bridge = getRequire()?.("MpsOverBridge");
      const module = getRequire()?.("MpsMessageToBridgeWrapper");
      if (
        !isRecord(ids) ||
        !isFunction(ids.bridgeMsgIdToMps) ||
        !isRecord(bridge) ||
        !isFunction(bridge.mps) ||
        !isRecord(module)
      )
        return null;
      const id = ids.bridgeMsgIdToMps(identity.messageId);
      if (!isRecord(id) || id.threadId !== identity.threadJid) return null;
      const mps = bridge.mps();
      const wrapperType = module.MpsMessageToBridgeWrapper;
      if (
        !isRecord(mps) ||
        !isFunction(mps.loadMessage) ||
        (!isRecord(wrapperType) && !isFunction(wrapperType))
      )
        return null;
      const fromTopLevel = Reflect.get(wrapperType, "fromTopLevel");
      if (!isFunction(fromTopLevel)) return null;
      const loaded = await mps.loadMessage({
        config: { shouldFetchSupplementals: false, strategy: "local-first" },
        debug: { purpose: "kiri-unsent-preview" },
        messageId: id.messageId,
        threadId: id.threadId,
      });
      if (
        !isPending() ||
        !isRecord(loaded) ||
        loaded.success !== true ||
        !isRecord(loaded.value)
      )
        return null;
      const request = getRevokeRequest(
        fromTopLevel.call(wrapperType, loaded.value.toplevelProtobuf),
      );
      return request?.messageId === identity.messageId &&
        request.threadJid === identity.threadJid
        ? request
        : null;
    } catch {
      return null;
    }
  };

  const renderLabel = (args: unknown[], result: unknown) => {
    if (!isEnabled() || result == null) return result;
    const message = args[0];
    if (
      !isRecord(message) ||
      message.isUnsent !== true ||
      typeof message.messageId !== "string"
    )
      return result;
    const React = getReactModule();
    const ids = getRequire()?.("MpsToBridgeMessageId");
    const accountId = documentAccountId;
    if (
      !React ||
      !accountId ||
      !isCurrent(accountId) ||
      typeof React.useEffect !== "function" ||
      !isRecord(ids) ||
      !isFunction(ids.bridgeMsgIdToMps)
    )
      return result;
    const parsed = ids.bridgeMsgIdToMps(message.messageId);
    if (!isRecord(parsed) || typeof parsed.threadId !== "string") return result;
    const identity = {
      accountId,
      threadJid: parsed.threadId,
      messageId: message.messageId,
    };
    return React.createElement(RetainedText, {
      ...identity,
      label: result,
      key: keyOf(identity),
    });
  };

  const patches: Record<
    string,
    { method: string; after: (args: unknown[], result: unknown) => unknown }
  > = {
    MAWBridgeBuildMsg: {
      method: "buildNewAndUpdatedMessageSharedParams",
      after: capture,
    },
    MpsRevokeMessageToBridgeMsg: {
      method: "revokeMessageToBridgeMsg",
      after: linkRevoke,
    },
    useMAWUnsendContentInSecureThread: {
      method: "default",
      after: renderLabel,
    },
  };
  const patchModules = (defineArgs: unknown[]) => {
    const name = defineArgs[0];
    const factory = defineArgs[2];
    const patch = typeof name === "string" ? patches[name] : undefined;
    if (!patch || !isFunction(factory)) return;
    defineArgs[2] = new Proxy(factory, {
      apply(target, context, args) {
        const result = Reflect.apply(target, context, args);
        for (let index = args.length - 1; index >= 0; index--) {
          const candidate = args[index];
          if (!isRecord(candidate) || !isFunction(candidate[patch.method]))
            continue;
          const original = candidate[patch.method] as AnyFunction;
          if (Reflect.get(original, "__kiriUnsentPatched") === true) break;
          const wrapped = applyArgsWrapper(
            original,
            function (original, methodArgs) {
              // Suspense/errors from the original must propagate without a second invocation.
              const value = original.apply(this, methodArgs);
              try {
                return patch.after(methodArgs, value);
              } catch {
                return value;
              }
            },
          );
          Object.defineProperty(wrapped, "__kiriUnsentPatched", {
            value: true,
          });
          candidate[patch.method] = wrapped;
          break;
        }
        return result;
      },
    });
  };
  return { patchModules, refresh, requestLookup, takeCapture, deliver };
};
