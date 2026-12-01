import { defineBackground } from "#imports";
import { createFacebookUnsentHandler } from "./facebook-unsent";

import { downloadVideoRequestSchema } from "~/app/content/bridge-contracts";
import { createUnsentMediaStorage } from "~/lib/facebook-unsent-media";
import { createUnsentMessageStore } from "~/lib/facebook-unsent-messages";
import { onMessage } from "~/lib/messaging";
import {
  StorageKey,
  getStorage,
  normalizeFacebookSettings,
} from "~/lib/storage-items";

const downloadVideo = (url: string) => {
  return new Promise<number>((resolve, reject) => {
    chrome.downloads.download(
      {
        url,
        saveAs: false,
      },
      (downloadId) => {
        const errorMessage = chrome.runtime.lastError?.message;

        if (errorMessage) {
          reject(new Error(errorMessage));
          return;
        }

        if (typeof downloadId !== "number") {
          reject(new Error("Chrome did not return a download id."));
          return;
        }

        resolve(downloadId);
      },
    );
  });
};

const handleVideoDownload = async (url: string) => {
  try {
    await downloadVideo(url);
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      error:
        error instanceof Error
          ? error.message
          : "The browser rejected the download request.",
    };
  }
};

export default defineBackground({
  type: "module",
  main() {
    const settings = getStorage(StorageKey.FACEBOOK_SETTINGS);
    const messages = createUnsentMessageStore(
      getStorage(StorageKey.FACEBOOK_UNSENT_MESSAGES),
      async () => normalizeFacebookSettings(await settings.getValue()),
      Date.now,
      createUnsentMediaStorage(),
    );
    void messages.prune().catch(() => undefined);
    settings.watch((value) => {
      if (!normalizeFacebookSettings(value).keepUnsentMessages) {
        void messages.clear().catch(() => undefined);
      }
    });
    const handleUnsent = createFacebookUnsentHandler(messages, async () =>
      normalizeFacebookSettings(await settings.getValue()),
    );
    onMessage("facebook-unsent-message", ({ data, sender }) =>
      handleUnsent(data, sender),
    );
    onMessage("download-facebook-video", async ({ data }) => {
      const parsedRequest = downloadVideoRequestSchema.safeParse(data);

      if (!parsedRequest.success) {
        return {
          ok: false as const,
          error: "The video URL is not a downloadable mp4.",
        };
      }

      return handleVideoDownload(parsedRequest.data.url);
    });

    onMessage("download-instagram-video", async ({ data }) => {
      const parsedRequest = downloadVideoRequestSchema.safeParse(data);

      if (!parsedRequest.success) {
        return {
          ok: false as const,
          error: "The video URL is not a downloadable mp4.",
        };
      }

      return handleVideoDownload(parsedRequest.data.url);
    });
  },
});
