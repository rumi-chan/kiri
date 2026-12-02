import {
  type UnsentMedia,
  decodeUnsentMedia,
  getUnsentMediaTag,
} from "~/lib/facebook-unsent-media";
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
  type UnsentDeleteCandidate,
  createUnsentDeleteCapture,
} from "./fb-unsent-delete";
import {
  createUnsentLegacyCapture,
  getLegacyMessageIdentity,
} from "./fb-unsent-legacy";
import { readUnsentDeletedMedia } from "./fb-unsent-media-read";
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
      takeCapture: (captureId: string) => Promise<UnsentMessageRequest | null>;
      deliver: (value: unknown) => void;
    };
  }
}

export const createFacebookUnsentHooks = (
  isEnabled: () => boolean,
  getEpoch: () => number = () => 0,
) => {
  const documentAccountId = getFacebookAccountId(document.cookie);
  let accountChanged = false;
  const previews = new Map<string, Preview>();
  const captures = new Map<
    string,
    { get: () => Promise<UnsentMessageRequest | null>; expiresAt: number }
  >();
  const pending = new Map<string, string>();
  const listeners = new Set<(reload: boolean) => void>();
  let accountTimer: number | undefined;
  let captureTimer: number | undefined;
  const pruneCaptures = () => {
    if (captureTimer !== undefined) window.clearTimeout(captureTimer);
    captureTimer = undefined;
    for (const [id, entry] of captures)
      if (entry.expiresAt <= Date.now()) captures.delete(id);
    const expiry = Math.min(
      ...[...captures.values()].map((entry) => entry.expiresAt),
    );
    if (Number.isFinite(expiry))
      captureTimer = window.setTimeout(
        pruneCaptures,
        Math.max(1, expiry - Date.now()),
      );
  };
  const keyOf = (identity: MessageIdentity) =>
    `${identity.accountId}\0${identity.threadJid}\0${identity.messageId}`;
  const isCurrent = (accountId: string) => {
    if (
      !accountChanged &&
      getFacebookAccountId(document.cookie) !== documentAccountId
    ) {
      accountChanged = true;
      queueMicrotask(refresh);
    }
    return !accountChanged && isEnabled() && accountId === documentAccountId;
  };
  const notify = (reload: boolean) => {
    for (const listener of listeners) listener(reload);
  };
  const refresh = () => {
    previews.clear();
    if (!isEnabled() || accountChanged) {
      captures.clear();
      pruneCaptures();
      deleteCapture.clear();
    }
    legacyCapture.refresh();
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
  const publishCapture = (candidate: UnsentDeleteCandidate) => {
    if (!isCurrent(candidate.accountId)) return;
    pruneCaptures();
    const captureId = crypto.randomUUID();
    captures.set(captureId, {
      get: async () => {
        const current = () =>
          isCurrent(candidate.accountId) && candidate.epoch === getEpoch();
        if (!current()) return null;
        const media = candidate.media
          ? await readUnsentDeletedMedia(candidate.media, current)
          : undefined;
        if (!current()) return null;
        const request = unsentMessageRequestSchema.safeParse({
          kind: "record",
          accountId: candidate.accountId,
          epoch: candidate.epoch,
          threadJid: candidate.threadJid,
          messageId: candidate.messageId,
          tombstoneId: candidate.tombstoneId,
          text: candidate.text,
          media,
        });
        return request.success ? request.data : null;
      },
      expiresAt: Date.now() + 60_000,
    });
    while (captures.size > UNSENT_MESSAGE_LIMIT) {
      const id = captures.keys().next().value;
      if (id === undefined) break;
      captures.delete(id);
    }
    pruneCaptures();
    publish({
      kind: "record",
      accountId: candidate.accountId,
      threadJid: candidate.threadJid,
      messageId: candidate.messageId,
      tombstoneId: candidate.tombstoneId,
      ...(candidate.media ? { mediaExpected: true as const } : {}),
      captureId,
    });
  };
  const getContext = () =>
    documentAccountId && isCurrent(documentAccountId)
      ? { accountId: documentAccountId, epoch: getEpoch() }
      : null;
  const deleteCapture = createUnsentDeleteCapture(getContext, publishCapture);
  const legacyCapture = createUnsentLegacyCapture(getContext, publishCapture);
  try {
    legacyCapture.attach(getRequire()?.("LSDatabaseSingleton"));
  } catch {}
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
  const takeCapture = async (captureId: string) => {
    const captured = captures.get(captureId);
    captures.delete(captureId);
    return captured && captured.expiresAt > Date.now() ? captured.get() : null;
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
  const checkAccount = () => {
    isCurrent(documentAccountId ?? "");
  };
  window.addEventListener("focus", checkAccount);
  document.addEventListener?.("visibilitychange", checkAccount);

  const RetainedMedia = ({ media }: { media: UnsentMedia }) => {
    const React = getReactModule();
    if (!React) return null;
    const [url, setUrl] = React.useState<string | undefined>(undefined);
    const tag = getUnsentMediaTag(media.mime);
    React.useEffect(() => {
      let objectUrl: string | undefined;
      try {
        const blob = decodeUnsentMedia(media);
        objectUrl = URL.createObjectURL(
          tag === "a"
            ? new Blob([blob], { type: "application/octet-stream" })
            : blob,
        );
        setUrl(objectUrl);
      } catch {
        setUrl(undefined);
      }
      return () => {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }, [media.id, media.dataUrl]);
    return React.createElement(
      tag,
      {
        "data-kiri-unsent-media": "",
        ...(tag === "a"
          ? { href: url, download: media.name }
          : {
              src: url,
              ...(tag === "img"
                ? { alt: media.name }
                : {
                    controls: true,
                    preload: "none",
                    "aria-label": media.name,
                  }),
            }),
        style: {
          display: "block",
          fontStyle: "normal",
          maxWidth: "100%",
          width: tag === "img" || tag === "video" ? "240px" : undefined,
          maxHeight: "320px",
          objectFit: "contain",
          marginTop: "4px",
        },
      },
      ...(tag === "a" ? [media.name] : []),
    );
  };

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
      accountTimer ??= window.setInterval(checkAccount, 1000);
      update(true);
      return () => {
        listeners.delete(update);
        if (listeners.size === 0) {
          window.clearInterval(accountTimer);
          accountTimer = undefined;
        }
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
        saved.media
          ? React.createElement(RetainedMedia, {
              media: saved.media,
              key: saved.media.id,
            })
          : null,
      ),
    );
  };

  const capture = (args: unknown[], result: unknown) => {
    const input = args[0];
    if (
      documentAccountId &&
      isCurrent(documentAccountId) &&
      isRecord(input) &&
      isRecord(result) &&
      input.type_ === "Revoked" &&
      typeof input.chatJid === "string" &&
      typeof result.messageId === "string"
    ) {
      void resolveRevoke({
        accountId: documentAccountId,
        threadJid: input.chatJid,
        messageId: result.messageId,
      }).then((request) => {
        if (request) deleteCapture.link(request);
      });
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
    if (request) deleteCapture.link(request);
    return result;
  };

  const resolveRevoke = async (identity: MessageIdentity) => {
    const isPending = () => isCurrent(identity.accountId);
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
        debug: { purpose: "kiri-unsent-revoke" },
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

  const RetainedLegacyLabel = ({
    element,
    identity,
  }: {
    element: { type: AnyFunction; props: Record<string, unknown> };
    identity: MessageIdentity;
  }) => {
    const bubble = Reflect.apply(element.type, undefined, [element.props]);
    const React = getReactModule();
    const module = getRequire()?.("MWV2TombstonedMessage.react");
    const bubbleType = isRecord(module) ? module.default : module;
    if (
      !React ||
      !isRecord(bubble) ||
      bubble.type !== bubbleType ||
      !isRecord(bubble.props)
    )
      return bubble;
    return React.createElement(
      bubble.type,
      { ...bubble.props, key: bubble.key },
      React.createElement(RetainedText, {
        ...identity,
        label: bubble.props.children,
        key: keyOf(identity),
      }),
    );
  };

  const patches: Record<
    string,
    {
      method: string;
      before?: (
        args: unknown[],
      ) => Promise<((succeeded?: boolean) => void) | undefined>;
      after?: (args: unknown[], result: unknown) => unknown;
    }
  > = {
    "MWV2ChatUnsentMessage.react": {
      method: "MWV2ChatUnsentMessage",
      after: (args, result) => {
        const props = args[0];
        if (
          !documentAccountId ||
          !isCurrent(documentAccountId) ||
          !isRecord(props) ||
          props.isSecureMessage === true ||
          props.outgoing === true ||
          !isRecord(props.message) ||
          props.message.isUnsent !== true
        )
          return result;
        const identity = getLegacyMessageIdentity(
          documentAccountId,
          props.message,
        );
        const React = getReactModule();
        if (
          !identity ||
          !React ||
          typeof React.useEffect !== "function" ||
          !isRecord(result) ||
          !isRecord(result.props)
        )
          return result;
        const children = Array.isArray(result.props.children)
          ? result.props.children
          : [result.props.children];
        const element = children[0];
        if (
          !isRecord(element) ||
          !isFunction(element.type) ||
          !isRecord(element.props) ||
          element.props.message !== props.message
        )
          return result;
        return React.createElement(
          result.type,
          { ...result.props, key: result.key },
          React.createElement(RetainedLegacyLabel, {
            element,
            identity,
            key: element.key,
          }),
          ...children.slice(1),
        );
      },
    },
    MAWBridgeBuildMsg: {
      method: "buildNewAndUpdatedMessageSharedParams",
      after: capture,
    },
    MAWBridgeDeleteMessagesHandler: {
      method: "call",
      before: deleteCapture.beforeDelete,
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
    if (!isFunction(factory)) return;
    if (name === "LSDatabaseSingleton") {
      defineArgs[2] = new Proxy(factory, {
        apply(target, context, args) {
          const result = Reflect.apply(target, context, args);
          for (const candidate of args)
            if (isRecord(candidate) && candidate.LSDatabaseSingleton)
              legacyCapture.attach(candidate);
          return result;
        },
      });
      return;
    }
    if (!patch) return;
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
              if (patch.before)
                return Promise.resolve()
                  .then(() => patch.before?.(methodArgs))
                  .catch(() => undefined)
                  .then(async (commit) => {
                    let value: unknown;
                    try {
                      value = await original.apply(this, methodArgs);
                    } catch (error) {
                      try {
                        commit?.(false);
                      } catch {}
                      throw error;
                    }
                    try {
                      commit?.();
                    } catch {
                      /* Observer errors must not change native deletion. */
                    }
                    return value;
                  });
              // Suspense/errors from the original must propagate without a second invocation.
              const value = original.apply(this, methodArgs);
              try {
                return patch.after ? patch.after(methodArgs, value) : value;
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
