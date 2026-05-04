import {
  type InstagramPageConfig,
  instagramDownloadVideoMessageSchema,
  instagramSetConfigMessageSchema,
} from "~/app/content/bridge-contracts";
import { InstagramBridgeEvent } from "~/app/content/bridge-events";
import { sendMessage } from "~/lib/messaging";
import {
  StorageKey,
  getStorage,
  hasLegacyInstagramSettingsFields,
  normalizeInstagramSettings,
} from "~/lib/storage-items";

import type { InstagramSettings } from "~/types";

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null;
};

const toInstagramPageConfig = (
  settings: Partial<InstagramSettings> | null | undefined,
): InstagramPageConfig => {
  const normalizedSettings = normalizeInstagramSettings(settings);

  return {
    blockSeen: normalizedSettings.hideReadReceipts,
    blockTyping: normalizedSettings.hideTypingIndicator,
    blockSeenStory: normalizedSettings.hideStoryViews,
    downloadVideos: normalizedSettings.downloadVideos,
  };
};

const postInstagramConfig = (settings: Partial<InstagramSettings> | null) => {
  const message = instagramSetConfigMessageSchema.parse({
    type: InstagramBridgeEvent.SET_CONFIG,
    payload: toInstagramPageConfig(settings),
  });

  window.postMessage(message, window.location.origin);
};

const handleWindowMessage = (event: MessageEvent) => {
  if (event.source !== window) return;
  if (!isRecord(event.data)) return;

  const downloadMessage = instagramDownloadVideoMessageSchema.safeParse(
    event.data,
  );

  if (!downloadMessage.success) return;

  void sendMessage("download-instagram-video", {
    url: downloadMessage.data.payload,
  }).catch(() => undefined);
};

export const startInstagramIsolatedWorld = () => {
  const instagramSettings = getStorage(StorageKey.INSTAGRAM_SETTINGS);

  void instagramSettings.getValue().then((settings) => {
    const normalizedSettings = normalizeInstagramSettings(settings);

    postInstagramConfig(normalizedSettings);

    if (hasLegacyInstagramSettingsFields(settings)) {
      void instagramSettings.setValue(normalizedSettings);
    }
  });

  const unwatchSettings = instagramSettings.watch((settings) => {
    postInstagramConfig(settings);
  });

  window.addEventListener("message", handleWindowMessage);

  return () => {
    unwatchSettings();
    window.removeEventListener("message", handleWindowMessage);
  };
};
