import {
  type UnsentMessageResponse,
  unsentMessageRequestSchema,
  unsentPageRequestSchema,
} from "~/lib/facebook-unsent-messages";
import { createUnsentCaptureCoordinator } from "./facebook-unsent-coordinator";

export const createFacebookUnsentHandler = (
  store: {
    handle: (request: unknown) => Promise<UnsentMessageResponse>;
    clear: () => Promise<void>;
    hasMessage: (identity: {
      accountId: string;
      threadJid: string;
      messageId: string;
      mediaExpected?: true;
    }) => Promise<boolean>;
  },
  getSettings: () => Promise<{
    keepUnsentMessages: boolean;
    unsentMessageEpoch: number;
  }>,
) => {
  const coordinator = createUnsentCaptureCoordinator();
  return async (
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
        return coordinator.run(
          JSON.stringify([
            payload.accountId,
            payload.threadJid,
            payload.messageId,
          ]),
          async () => {
            if (!(await isCurrent())) return { ok: false };
            if (await store.hasMessage(payload)) return { ok: true };
            const result = await chrome.scripting.executeScript({
              target,
              world: "MAIN",
              func: async (captureId: string) =>
                (await window.__kiriUnsentBridge?.takeCapture(captureId)) ??
                null,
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
              captured.data.tombstoneId !== payload.tombstoneId ||
              (captured.data.epoch ?? 0) !== consent.unsentMessageEpoch ||
              !(await isCurrent())
            )
              return { ok: false };
            const saved = await store.handle(captured.data);
            return {
              ok:
                saved.ok &&
                (!payload.mediaExpected || captured.data.media !== undefined),
            };
          },
        );
      }
      const result = await store.handle(payload);
      if (!result.ok) return { ok: false };
      if (payload.kind === "lookup") {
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
};
