import { UNSENT_MEDIA_MAX_BYTES } from "~/lib/facebook-unsent-media";
import {
  UNSENT_MESSAGE_LIMIT,
  type UnsentMessageRequest,
} from "~/lib/facebook-unsent-messages";
import type { UnsentMediaSource } from "./fb-unsent-media-read";
import { getRequire, isFunction, isRecord } from "./hijack-core";

type Context = { accountId: string; epoch: number };
type Revoke = Extract<UnsentMessageRequest, { kind: "revoke" }>;
export type UnsentDeleteCandidate = Context & {
  threadJid: string;
  messageId: string;
  tombstoneId: string;
  text?: string;
  media?: UnsentMediaSource;
};
type Snapshot = Omit<UnsentDeleteCandidate, "tombstoneId">;

export const createUnsentDeleteCapture = (
  getContext: () => Context | null,
  emit: (candidate: UnsentDeleteCandidate) => void,
  clock = Date.now,
) => {
  const snapshots = new Map<string, { value: Snapshot; expiresAt: number }>();
  const revokes = new Map<string, { value: Revoke; expiresAt: number }>();
  let timer: number | undefined;
  const key = (accountId: string, threadJid: string, messageId: string) =>
    JSON.stringify([accountId, threadJid, messageId]);
  const prune = <T>(map: Map<string, { value: T; expiresAt: number }>) => {
    for (const [id, entry] of map)
      if (entry.expiresAt <= clock()) map.delete(id);
    while (map.size > UNSENT_MESSAGE_LIMIT) {
      const first = map.keys().next().value;
      if (first === undefined) break;
      map.delete(first);
    }
  };
  const match = (id: string) => {
    prune(snapshots);
    prune(revokes);
    const snapshot = snapshots.get(id)?.value;
    const revoke = revokes.get(id)?.value;
    const context = getContext();
    if (!snapshot || !revoke || !context) return;
    snapshots.delete(id);
    revokes.delete(id);
    if (
      snapshot.accountId !== context.accountId ||
      snapshot.epoch !== context.epoch
    )
      return;
    emit({ ...snapshot, tombstoneId: revoke.messageId });
  };
  const scheduleCleanup = () => {
    if (timer !== undefined) return;
    const expiry = Math.min(
      ...[...snapshots.values(), ...revokes.values()].map(
        (entry) => entry.expiresAt,
      ),
    );
    if (!Number.isFinite(expiry)) return;
    timer = window.setTimeout(
      () => {
        timer = undefined;
        prune(snapshots);
        prune(revokes);
        scheduleCleanup();
      },
      Math.max(1, expiry - clock()),
    );
  };
  return {
    beforeDelete: async (args: unknown[]) => {
      const context = getContext();
      const tx = args[0];
      const payload = args[1];
      if (
        !context ||
        !isRecord(tx) ||
        !isRecord(payload) ||
        typeof payload.threadJid !== "string" ||
        !Array.isArray(payload.messages)
      )
        return;
      const table = tx.messages;
      const i64 = getRequire()?.("I64");
      const reql = getRequire()?.("ReQL");
      const vault = getRequire()?.("MAWVault");
      if (
        !isRecord(table) ||
        !isFunction(table.index) ||
        !isRecord(i64) ||
        !isFunction(i64.to_string) ||
        !isFunction(i64.to_float) ||
        !isRecord(reql) ||
        !isFunction(reql.fromTableAscending) ||
        !isFunction(reql.toArrayAsync)
      )
        return;
      const index = table.index("messageId");
      if (!isRecord(index) || !isFunction(index.get)) return;
      const toFloat = i64.to_float;
      const number = (value: unknown) =>
        typeof value === "number"
          ? value
          : value == null
            ? 0
            : Number(toFloat(value));
      const prepared: Snapshot[] = [];
      for (const item of payload.messages.slice(0, UNSENT_MESSAGE_LIMIT)) {
        if (
          !isRecord(item) ||
          typeof item.msgId !== "string" ||
          !item.msgId.startsWith(`${payload.threadJid}.`)
        )
          continue;
        const row = await index.get(item.msgId);
        if (
          !isRecord(row) ||
          row.messageId !== item.msgId ||
          row.senderId == null ||
          row.isAdminMessage === true ||
          row.isUnsent === true ||
          row.isVisibilityPlaceholder === true ||
          number(row.ephemeralDurationInSec) > 0
        )
          continue;
        const sender =
          typeof row.senderId === "string"
            ? row.senderId
            : i64.to_string(row.senderId);
        if (sender === context.accountId) continue;
        const query = reql.fromTableAscending(tx.attachments);
        if (!isRecord(query) || !isFunction(query.getKeyRange)) continue;
        const attachments = await reql.toArrayAsync(
          query.getKeyRange(row.threadKey, row.messageId),
        );
        if (
          !Array.isArray(attachments) ||
          attachments.some(
            (a) =>
              isRecord(a) &&
              (a.ephemeralMediaState != null ||
                a.ephemeralMediaViewMode != null),
          )
        )
          continue;
        const attachment = attachments.find(
          (a) =>
            isRecord(a) &&
            a.hasMedia === true &&
            a.hasXma !== true &&
            a.receiverFetchId == null &&
            typeof a.attachmentFbid === "string" &&
            a.attachmentFbid.length <= 512 &&
            number(a.filesize) <= UNSENT_MEDIA_MAX_BYTES,
        );
        let text: unknown;
        if (
          typeof row.text === "string" &&
          isRecord(vault) &&
          isFunction(vault.unvault)
        )
          text = vault.unvault(row.text);
        const validText =
          typeof text === "string" && text.length > 0 && text.length <= 10_000
            ? text
            : undefined;
        if (!validText && !isRecord(attachment)) continue;
        const snapshot: Snapshot = {
          ...context,
          threadJid: payload.threadJid,
          messageId: item.msgId,
          ...(validText ? { text: validText } : {}),
          ...(isRecord(attachment)
            ? {
                media: {
                  hash: String(attachment.attachmentFbid),
                  ...(number(attachment.filesize) > 0
                    ? { size: number(attachment.filesize) }
                    : {}),
                  name:
                    typeof attachment.filename === "string"
                      ? attachment.filename
                      : "Media",
                },
              }
            : {}),
        };
        prepared.push(snapshot);
      }
      const expiresAt = clock() + 60_000;
      const preparedTimer = window.setTimeout(() => {
        prepared.length = 0;
      }, 60_000);
      return (succeeded = true) => {
        window.clearTimeout(preparedTimer);
        if (!succeeded || expiresAt <= clock()) {
          prepared.length = 0;
          return;
        }
        for (const snapshot of prepared) {
          const current = getContext();
          if (
            !current ||
            current.accountId !== snapshot.accountId ||
            current.epoch !== snapshot.epoch
          )
            continue;
          const id = key(
            snapshot.accountId,
            snapshot.threadJid,
            snapshot.messageId,
          );
          snapshots.set(id, { value: snapshot, expiresAt });
          match(id);
          prune(snapshots);
        }
        scheduleCleanup();
        prepared.length = 0;
      };
    },
    link: (revoke: Revoke) => {
      const context = getContext();
      if (
        !context ||
        revoke.accountId !== context.accountId ||
        !revoke.originalMessageId.startsWith(`${revoke.threadJid}.`) ||
        !revoke.messageId.startsWith(`${revoke.threadJid}.`)
      )
        return;
      const id = key(
        revoke.accountId,
        revoke.threadJid,
        revoke.originalMessageId,
      );
      revokes.set(id, { value: revoke, expiresAt: clock() + 60_000 });
      match(id);
      prune(revokes);
      scheduleCleanup();
    },
    clear: () => {
      snapshots.clear();
      revokes.clear();
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    },
  };
};
