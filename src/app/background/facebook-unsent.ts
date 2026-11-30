import {
  type UnsentMessageResponse,
  unsentMessageRequestSchema,
  unsentPageRequestSchema,
} from "~/lib/facebook-unsent-messages";

export const createFacebookUnsentHandler =
  (
    store: {
      handle: (request: unknown) => Promise<UnsentMessageResponse>;
      clear: () => Promise<void>;
      hasThread: (identity: {
        accountId: string;
        threadJid: string;
      }) => Promise<boolean>;
    },
    getSettings: () => Promise<{
      keepUnsentMessages: boolean;
      unsentMessageEpoch: number;
    }>,
  ) =>
  async (
    data: unknown,
    sender: { url?: string; tab?: { id?: number }; frameId?: number },
  ) => {
    try {
      const url = new URL(sender.url ?? "");
      const request = unsentPageRequestSchema.safeParse(data);
      if (
        url.protocol !== "https:" ||
        !/(^|\.)(facebook|messenger)\.com$/.test(url.hostname) ||
        sender.tab?.id === undefined ||
        !request.success
      )
        return { ok: false };
      const consent = await getSettings();
      if (!consent.keepUnsentMessages) {
        await store.clear();
        return { ok: false };
      }
      const isCurrent = async () => {
        const current = await getSettings();
        return (
          current.keepUnsentMessages &&
          current.unsentMessageEpoch === consent.unsentMessageEpoch
        );
      };
      const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
      const payload = request.data;
      if (payload.kind === "record") {
        const result = await chrome.scripting.executeScript({
          target,
          world: "MAIN",
          func: (captureId: string) =>
            window.__kiriUnsentBridge?.takeCapture(captureId) ?? null,
          args: [payload.captureId],
        });
        const captured = unsentMessageRequestSchema.safeParse(
          result[0]?.result,
        );
        if (
          !captured.success ||
          captured.data.kind !== "record" ||
          captured.data.accountId !== payload.accountId ||
          captured.data.threadJid !== payload.threadJid ||
          captured.data.messageId !== payload.messageId ||
          !(await isCurrent())
        )
          return { ok: false };
        const saved = await store.handle(captured.data);
        return { ok: saved.ok };
      }
      let result = await store.handle(payload);
      if (!result.ok) return { ok: false };
      if (payload.kind === "lookup") {
        if (
          !result.message &&
          (await store.hasThread(payload)) &&
          (await isCurrent())
        ) {
          const resolved = await chrome.scripting.executeScript({
            target,
            world: "MAIN",
            func: async (value: unknown) =>
              (await window.__kiriUnsentBridge?.resolveRevoke(value)) ?? null,
            args: [payload],
          });
          const linked = unsentMessageRequestSchema.safeParse(
            resolved[0]?.result,
          );
          if (
            linked.success &&
            linked.data.kind === "revoke" &&
            linked.data.accountId === payload.accountId &&
            linked.data.threadJid === payload.threadJid &&
            linked.data.messageId === payload.messageId &&
            (await isCurrent())
          ) {
            await store.handle(linked.data);
            result = await store.handle(payload);
            if (!result.ok) return { ok: false };
          }
        }
        if (!(await isCurrent())) return { ok: false };
        await chrome.scripting.executeScript({
          target,
          world: "MAIN",
          func: (value: unknown) => {
            window.__kiriUnsentBridge?.deliver(value);
          },
          args: [{ ...payload, message: result.message }],
        });
      }
      return { ok: true };
    } catch {
      return { ok: false };
    }
  };
