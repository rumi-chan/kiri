import { UNSENT_MEDIA_MAX_BYTES } from "~/lib/facebook-unsent-media";
import { UNSENT_MESSAGE_LIMIT } from "~/lib/facebook-unsent-messages";
import type { UnsentDeleteCandidate } from "./fb-unsent-delete";
import {
  type UnsentMediaSource,
  isUnsentMediaUrl,
} from "./fb-unsent-media-read";
import { getRequire, isFunction, isRecord } from "./hijack-core";

type Context = { accountId: string; epoch: number };
const nativeNumber = (value: unknown) => {
  if (value == null) return 0;
  if (typeof value === "number") return value;
  const i64 = getRequire()?.("I64");
  return isRecord(i64) && isFunction(i64.to_float)
    ? Number(i64.to_float(value))
    : Number.NaN;
};
const nativeId = (value: unknown) => {
  if (typeof value === "string") return value;
  const i64 = getRequire()?.("I64");
  return value != null && isRecord(i64) && isFunction(i64.to_string)
    ? i64.to_string(value)
    : undefined;
};
export const getLegacyMessageIdentity = (accountId: string, row: unknown) => {
  if (
    !isRecord(row) ||
    typeof row.messageId !== "string" ||
    !row.messageId.startsWith("mid.")
  )
    return null;
  const thread = nativeId(row.threadKey);
  if (typeof thread !== "string" || !/^\d{1,32}$/.test(thread)) return null;
  const threadJid = `ls:${thread}`;
  const messageId = `${threadJid}.${row.messageId}`;
  return messageId.length <= 512 ? { accountId, threadJid, messageId } : null;
};
const mediaSource = (row: unknown): UnsentMediaSource | undefined => {
  if (!isRecord(row)) return;
  const types = getRequire()?.("MessagingAttachmentType");
  const type = nativeNumber(row.attachmentType);
  if (
    (row.hasMedia !== true && (!isRecord(types) || type !== types.FILE)) ||
    (isRecord(types) &&
      (type === types.EPHEMERAL_IMAGE || type === types.EPHEMERAL_VIDEO)) ||
    row.hasXma === true ||
    row.receiverFetchId != null ||
    row.ephemeralMediaState != null ||
    row.ephemeralMediaViewMode != null
  )
    return;
  const size = nativeNumber(row.filesize);
  if (!Number.isFinite(size) || size < 0 || size > UNSENT_MEDIA_MAX_BYTES)
    return;
  const urls = [
    ...new Set(
      [row.playableUrl, row.playableUrlFallback].filter(isUnsentMediaUrl),
    ),
  ];
  if (!urls.length) return;
  return {
    urls,
    name: typeof row.filename === "string" ? row.filename : "Media",
    ...(typeof row.playableUrlMimeType === "string" &&
    row.playableUrlMimeType.length <= 127
      ? { mime: row.playableUrlMimeType }
      : {}),
    ...(size > 0 ? { size } : {}),
  };
};

export const createUnsentLegacyCapture = (
  getContext: () => Context | null,
  emit: (value: UnsentDeleteCandidate) => void,
  clock = Date.now,
) => {
  type Entry = {
    candidate: UnsentDeleteCandidate;
    expiresAt: number;
  };
  const pending = new Map<string, Entry>();
  // shortcut: retains one attachment per message; use a list when adding albums.
  const attachments = new Map<
    string,
    { source: UnsentMediaSource; expiresAt: number }
  >();
  let store: Record<string, unknown> | undefined;
  let active: Context | null = null;
  let unsubscribers: Array<() => void> = [];
  let timer: number | undefined;
  const keyOf = (identity: { accountId: string; messageId: string }) =>
    JSON.stringify([identity.accountId, identity.messageId]);
  const current = (context: Context) => {
    const now = getContext();
    return now?.accountId === context.accountId && now.epoch === context.epoch;
  };
  const prune = () => {
    for (const map of [pending, attachments]) {
      for (const [id, entry] of map)
        if (entry.expiresAt <= clock()) map.delete(id);
      while (map.size > UNSENT_MESSAGE_LIMIT) {
        const id = map.keys().next().value;
        if (id === undefined) break;
        map.delete(id);
      }
    }
  };
  const schedule = () => {
    prune();
    if (timer !== undefined) return;
    const expiry = Math.min(
      ...[...pending.values(), ...attachments.values()].map(
        (entry) => entry.expiresAt,
      ),
    );
    if (Number.isFinite(expiry))
      timer = window.setTimeout(
        () => {
          timer = undefined;
          schedule();
        },
        Math.max(1, expiry - clock()),
      );
  };
  const clear = () => {
    for (const unsubscribe of unsubscribers)
      try {
        unsubscribe();
      } catch {}
    unsubscribers = [];
    active = null;
    pending.clear();
    attachments.clear();
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
  };
  const flush = () => {
    prune();
    for (const [key, entry] of pending) {
      const source = attachments.get(key)?.source;
      pending.delete(key);
      attachments.delete(key);
      if (
        entry.expiresAt > clock() &&
        current(entry.candidate) &&
        (entry.candidate.text || source)
      )
        emit({ ...entry.candidate, ...(source ? { media: source } : {}) });
    }
  };
  const refresh = () => {
    const context = getContext();
    if (context && active && current(active)) return;
    clear();
    if (!context || !store) return;
    const tables = store.tables;
    if (
      !isRecord(tables) ||
      !isRecord(tables.messages) ||
      !isFunction(tables.messages.subscribe) ||
      !isRecord(tables.attachments) ||
      !isFunction(tables.attachments.subscribe) ||
      !isFunction(store.subscribeToCommit)
    )
      return;
    try {
      active = context;
      const messageSubscription = tables.messages.subscribe(
        (_key: unknown, change: unknown) => {
          try {
            if (
              !current(context) ||
              !isRecord(change) ||
              change.operation !== "put" ||
              !isRecord(change.prevValue) ||
              !isRecord(change.value)
            )
              return;
            const old = change.prevValue;
            const next = change.value;
            if (
              next.isUnsent !== true ||
              old.isUnsent === true ||
              old.isAdminMessage === true ||
              old.isExpired === true ||
              old.isVisibilityPlaceholder === true ||
              next.isExpired === true ||
              nativeNumber(old.ephemeralDurationInSec) > 0 ||
              old.ephemeralExpirationTs != null ||
              nativeId(old.senderId) === context.accountId
            )
              return;
            const identity = getLegacyMessageIdentity(context.accountId, old);
            const nextIdentity = getLegacyMessageIdentity(
              context.accountId,
              next,
            );
            if (
              !identity ||
              identity.messageId !== nextIdentity?.messageId ||
              old.senderId == null
            )
              return;
            const vault = getRequire()?.("MAWVault");
            const text =
              typeof old.text === "string"
                ? isRecord(vault) && isFunction(vault.unvault)
                  ? vault.unvault(old.text)
                  : old.text
                : undefined;
            const candidate: UnsentDeleteCandidate = {
              ...context,
              ...identity,
              tombstoneId: identity.messageId,
              ...(typeof text === "string" &&
              text.length > 0 &&
              text.length <= 10_000
                ? { text }
                : {}),
            };
            pending.set(keyOf(identity), {
              candidate,
              expiresAt: clock() + 60_000,
            });
            schedule();
          } catch {}
        },
        {},
        ["isUnsent"],
      );
      if (isFunction(messageSubscription))
        unsubscribers.push(messageSubscription);
      const attachmentSubscription = tables.attachments.subscribe(
        (_key: unknown, change: unknown) => {
          try {
            if (
              !current(context) ||
              !isRecord(change) ||
              change.operation !== "delete"
            )
              return;
            const identity = getLegacyMessageIdentity(
              context.accountId,
              change.prevValue,
            );
            const source = mediaSource(change.prevValue);
            if (identity && source) {
              attachments.set(keyOf(identity), {
                source,
                expiresAt: clock() + 60_000,
              });
              schedule();
            }
          } catch {}
        },
        {},
      );
      if (isFunction(attachmentSubscription))
        unsubscribers.push(attachmentSubscription);
      const commitSubscription = store.subscribeToCommit(() => {
        if (current(context)) flush();
      });
      if (isFunction(commitSubscription))
        unsubscribers.push(commitSubscription);
    } catch {
      clear();
    }
  };
  const attach = (module: unknown) => {
    if (!isRecord(module) || !module.LSDatabaseSingleton) return;
    void Promise.resolve(module.LSDatabaseSingleton)
      .then((value) => {
        if (isRecord(value)) {
          if (store === value) return;
          clear();
          store = value;
          refresh();
        }
      })
      .catch(() => undefined);
  };
  return { attach, refresh, clear };
};
