import { z } from "zod";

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
    z.object({ ...identity, kind: z.literal("record"), text: textSchema }),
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
      (value.kind !== "revoke" ||
        sameThread({ ...value, messageId: value.originalMessageId })),
  );

const savedMessageSchema = z
  .object({
    ...identity,
    text: textSchema.optional(),
    tombstoneId: identity.messageId.optional(),
    savedAt: z.number().int().nonnegative(),
    epoch: z.number().int().nonnegative().default(0),
  })
  .refine(
    (value) =>
      sameThread(value) &&
      (value.text !== undefined || value.tombstoneId !== undefined) &&
      (value.tombstoneId === undefined ||
        sameThread({ ...value, messageId: value.tombstoneId })),
  );

export const unsentMessageResultSchema = z.object({
  ...identity,
  message: z
    .object({ text: textSchema, savedAt: z.number().int().nonnegative() })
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
  return value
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
};

export const updateUnsentMessages = (
  value: unknown,
  request: Exclude<UnsentMessageRequest, { kind: "lookup" }>,
  now = Date.now(),
  epoch = 0,
): SavedUnsentMessage[] => {
  const messages = normalizeUnsentMessages(value, now, epoch);
  const messageId =
    request.kind === "revoke" ? request.originalMessageId : request.messageId;
  const index = messages.findIndex(
    (message) =>
      message.accountId === request.accountId &&
      message.threadJid === request.threadJid &&
      message.messageId === messageId,
  );
  const previous = messages[index];
  const message: SavedUnsentMessage = previous ?? {
    accountId: request.accountId,
    threadJid: request.threadJid,
    messageId,
    savedAt: now,
    epoch,
  };
  if (request.kind === "revoke") message.tombstoneId = request.messageId;
  else if (message.tombstoneId === undefined || message.text === undefined) {
    if (message.text !== request.text) message.savedAt = now;
    message.text = request.text;
  }
  if (index >= 0) messages.splice(index, 1);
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
) => {
  let pending: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(action: () => Promise<T>): Promise<T> => {
    const result = pending.then(action);
    pending = result.catch(() => undefined);
    return result;
  };
  return {
    clear: () => enqueue(() => storage.setValue([])),
    hasThread: (identity: { accountId: string; threadJid: string }) =>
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
            message.text !== undefined,
        );
      }),
    handle: (input: unknown): Promise<UnsentMessageResponse> =>
      enqueue(async (): Promise<UnsentMessageResponse> => {
        const parsed = unsentMessageRequestSchema.safeParse(input);
        if (!parsed.success) return { ok: false };
        const settings = await getSettings();
        if (!settings.keepUnsentMessages) {
          await storage.setValue([]);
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
        if (request.kind !== "lookup") {
          await storage.setValue(
            updateUnsentMessages(
              messages,
              request,
              now,
              settings.unsentMessageEpoch,
            ),
          );
          return { ok: true, message: null };
        }
        if (!Array.isArray(raw) || raw.length !== messages.length) {
          await storage.setValue(messages);
        }
        const saved = messages.find(
          (message) =>
            message.accountId === request.accountId &&
            message.threadJid === request.threadJid &&
            message.tombstoneId === request.messageId,
        );
        return {
          ok: true,
          message:
            saved?.text === undefined
              ? null
              : { text: saved.text, savedAt: saved.savedAt },
        };
      }).catch(() => ({ ok: false as const })),
  };
};
