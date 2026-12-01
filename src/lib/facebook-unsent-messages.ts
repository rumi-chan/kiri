import { z } from "zod";
import {
  UNSENT_MEDIA_TOTAL_BYTES,
  type UnsentMediaStorage,
  decodeUnsentMedia,
  encodeUnsentMedia,
  unsentMediaInfoSchema,
  unsentMediaSchema,
} from "./facebook-unsent-media";

export const UNSENT_MESSAGE_LIMIT = 200;
export const UNSENT_MESSAGE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

export const getFacebookAccountId = (cookie: string) =>
  /(?:^|;\s*)c_user=(\d{1,32})(?:;|$)/.exec(cookie)?.[1];

const identity = {
  accountId: z.string().regex(/^\d{1,32}$/),
  threadJid: z.string().min(1).max(128),
  messageId: z.string().min(1).max(512),
};
const textSchema = z.string().min(1).max(10_000);
const sameThread = (value: { threadJid: string; messageId: string }) =>
  value.messageId.startsWith(`${value.threadJid}.`);

export const unsentMessageRequestSchema = z
  .discriminatedUnion("kind", [
    z.object({
      ...identity,
      kind: z.literal("record"),
      tombstoneId: identity.messageId,
      epoch: z.number().int().nonnegative().optional(),
      text: textSchema.optional(),
      media: unsentMediaSchema.optional(),
    }),
    z.object({
      ...identity,
      kind: z.literal("revoke"),
      originalMessageId: identity.messageId,
    }),
    z.object({ ...identity, kind: z.literal("lookup") }),
  ])
  .refine(
    (value) =>
      sameThread(value) &&
      (value.kind !== "record" ||
        ((value.text !== undefined || value.media !== undefined) &&
          sameThread({ ...value, messageId: value.tombstoneId }))) &&
      (value.kind !== "revoke" ||
        sameThread({ ...value, messageId: value.originalMessageId })),
  );

// The shared page event bus carries handles, never message contents.
export const unsentPageRequestSchema = z
  .discriminatedUnion("kind", [
    z
      .object({
        ...identity,
        kind: z.literal("record"),
        captureId: z.string().uuid(),
        tombstoneId: identity.messageId,
        mediaExpected: z.literal(true).optional(),
      })
      .strict(),
    z
      .object({
        ...identity,
        kind: z.literal("revoke"),
        originalMessageId: identity.messageId,
      })
      .strict(),
    z
      .object({
        ...identity,
        kind: z.literal("lookup"),
        requestId: z.string().uuid(),
      })
      .strict(),
  ])
  .refine(
    (value) =>
      sameThread(value) &&
      (value.kind !== "record" ||
        sameThread({ ...value, messageId: value.tombstoneId })) &&
      (value.kind !== "revoke" ||
        sameThread({ ...value, messageId: value.originalMessageId })),
  );

const savedMessageSchema = z
  .object({
    ...identity,
    text: textSchema.optional(),
    media: unsentMediaInfoSchema.optional(),
    tombstoneId: identity.messageId,
    savedAt: z.number().int().nonnegative(),
    epoch: z.number().int().nonnegative().default(0),
  })
  .refine(
    (value) =>
      sameThread(value) &&
      (value.text !== undefined || value.media !== undefined) &&
      sameThread({ ...value, messageId: value.tombstoneId }),
  );

export const unsentMessageResultSchema = z.object({
  ...identity,
  message: z
    .object({
      text: textSchema.optional(),
      media: unsentMediaSchema.optional(),
      savedAt: z.number().int().nonnegative(),
    })
    .nullable(),
});
export const unsentMessageDeliverySchema = unsentMessageResultSchema.extend({
  requestId: z.string().uuid(),
});

export type UnsentMessageRequest = z.infer<typeof unsentMessageRequestSchema>;
export type UnsentPageRequest = z.infer<typeof unsentPageRequestSchema>;
export type SavedUnsentMessage = z.infer<typeof savedMessageSchema>;
export type UnsentMessageResult = z.infer<typeof unsentMessageResultSchema>;
export type UnsentMessageResponse =
  | { ok: true; message: UnsentMessageResult["message"] }
  | { ok: false };

export const normalizeUnsentMessages = (
  value: unknown,
  now = Date.now(),
  epoch = 0,
) => {
  if (!Array.isArray(value)) return [];
  const messages = value
    .flatMap((item) => {
      const parsed = savedMessageSchema.safeParse(item);
      return parsed.success &&
        parsed.data.epoch === epoch &&
        parsed.data.savedAt > now - UNSENT_MESSAGE_MAX_AGE &&
        parsed.data.savedAt <= now
        ? [parsed.data]
        : [];
    })
    .sort((a, b) => a.savedAt - b.savedAt)
    .slice(-UNSENT_MESSAGE_LIMIT);
  let bytes = messages.reduce(
    (sum, message) => sum + (message.media?.size ?? 0),
    0,
  );
  while (bytes > UNSENT_MEDIA_TOTAL_BYTES && messages.length)
    bytes -= messages.shift()?.media?.size ?? 0;
  return messages;
};

export const updateUnsentMessages = (
  value: unknown,
  request: Exclude<UnsentMessageRequest, { kind: "lookup" }>,
  now = Date.now(),
  epoch = 0,
): SavedUnsentMessage[] => {
  const messages = normalizeUnsentMessages(value, now, epoch);
  if (request.kind === "revoke") return messages;
  const messageId = request.messageId;
  const previous = messages.find(
    (message) =>
      message.accountId === request.accountId &&
      message.threadJid === request.threadJid &&
      message.messageId === messageId,
  );
  if (previous) {
    if (request.media && !previous.media)
      previous.media = unsentMediaInfoSchema.parse(request.media);
    return normalizeUnsentMessages(messages, now, epoch);
  }
  const message: SavedUnsentMessage = {
    accountId: request.accountId,
    threadJid: request.threadJid,
    messageId,
    tombstoneId: request.tombstoneId,
    savedAt: now,
    epoch,
  };
  if (request.text !== undefined) {
    message.text = request.text;
  }
  if (request.media) {
    message.media = unsentMediaInfoSchema.parse(request.media);
  }
  return normalizeUnsentMessages([...messages, message], now, epoch);
};

export const createUnsentMessageStore = (
  storage: {
    getValue: () => Promise<unknown>;
    setValue: (value: SavedUnsentMessage[]) => Promise<void>;
  },
  getSettings: () => Promise<{
    keepUnsentMessages: boolean;
    unsentMessageEpoch: number;
  }>,
  clock = Date.now,
  mediaStorage?: UnsentMediaStorage,
) => {
  let pending: Promise<unknown> = Promise.resolve();
  const mediaKey = (
    message: Pick<SavedUnsentMessage, "accountId" | "threadJid" | "messageId">,
    id: string,
  ) =>
    JSON.stringify([
      message.accountId,
      message.threadJid,
      message.messageId,
      id,
    ]);
  const enqueue = <T>(action: () => Promise<T>): Promise<T> => {
    const result = pending.then(action);
    pending = result.catch(() => undefined);
    return result;
  };
  const retainMedia = (messages: SavedUnsentMessage[]) =>
    mediaStorage?.retain(
      messages.flatMap((message) =>
        message.media ? [mediaKey(message, message.media.id)] : [],
      ),
    );
  return {
    prune: () =>
      enqueue(async () => {
        const settings = await getSettings();
        const messages = settings.keepUnsentMessages
          ? normalizeUnsentMessages(
              await storage.getValue(),
              clock(),
              settings.unsentMessageEpoch,
            )
          : [];
        await storage.setValue(messages);
        await retainMedia(messages);
      }),
    clear: () =>
      enqueue(async () => {
        await Promise.all([storage.setValue([]), retainMedia([])]);
      }),
    hasMessage: (identity: {
      accountId: string;
      threadJid: string;
      messageId: string;
      mediaExpected?: true;
    }) =>
      enqueue(async () => {
        const settings = await getSettings();
        if (!settings.keepUnsentMessages) return false;
        return normalizeUnsentMessages(
          await storage.getValue(),
          clock(),
          settings.unsentMessageEpoch,
        ).some(
          (message) =>
            message.accountId === identity.accountId &&
            message.threadJid === identity.threadJid &&
            message.messageId === identity.messageId &&
            (!identity.mediaExpected || message.media !== undefined) &&
            (message.text !== undefined || message.media !== undefined),
        );
      }),
    handle: (input: unknown): Promise<UnsentMessageResponse> =>
      enqueue(async (): Promise<UnsentMessageResponse> => {
        const parsed = unsentMessageRequestSchema.safeParse(input);
        if (!parsed.success) return { ok: false };
        const settings = await getSettings();
        if (!settings.keepUnsentMessages) {
          await Promise.all([storage.setValue([]), retainMedia([])]);
          return { ok: false };
        }
        const raw = await storage.getValue();
        const now = clock();
        const messages = normalizeUnsentMessages(
          raw,
          now,
          settings.unsentMessageEpoch,
        );
        const request = parsed.data;
        if (request.kind === "revoke") return { ok: true, message: null };
        if (
          request.kind === "record" &&
          (request.epoch ?? 0) !== settings.unsentMessageEpoch
        )
          return { ok: false };
        if (request.kind !== "lookup") {
          if (request.kind === "record" && request.media) {
            if (!mediaStorage) return { ok: false };
            const alreadySaved = messages.some(
              (message) =>
                message.accountId === request.accountId &&
                message.threadJid === request.threadJid &&
                message.messageId === request.messageId &&
                message.media,
            );
            if (!alreadySaved)
              await mediaStorage.put(
                mediaKey(request, request.media.id),
                decodeUnsentMedia(request.media),
              );
          }
          const updated = updateUnsentMessages(
            messages,
            request,
            now,
            settings.unsentMessageEpoch,
          );
          try {
            await storage.setValue(updated);
          } catch (error) {
            await retainMedia(messages);
            throw error;
          }
          await retainMedia(updated);
          return { ok: true, message: null };
        }
        if (!Array.isArray(raw) || raw.length !== messages.length) {
          await storage.setValue(messages);
        }
        await retainMedia(messages);
        const saved = messages.find(
          (message) =>
            message.accountId === request.accountId &&
            message.threadJid === request.threadJid &&
            message.tombstoneId === request.messageId,
        );
        const blob =
          saved?.media &&
          (await mediaStorage?.get(mediaKey(saved, saved.media.id)));
        return {
          ok: true,
          message:
            !saved || (saved.text === undefined && !blob)
              ? null
              : {
                  ...(saved.text !== undefined ? { text: saved.text } : {}),
                  ...(blob && saved.media
                    ? { media: await encodeUnsentMedia(saved.media, blob) }
                    : {}),
                  savedAt: saved.savedAt,
                },
        };
      }).catch(() => ({ ok: false as const })),
  };
};
