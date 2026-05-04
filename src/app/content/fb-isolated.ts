import {
  type FacebookPageConfig,
  facebookDownloadVideoMessageSchema,
  facebookSetConfigMessageSchema,
  facebookStoryReactionSuccessMessageSchema,
} from "~/app/content/bridge-contracts";
import { FacebookBridgeEvent } from "~/app/content/bridge-events";
import { sendMessage } from "~/lib/messaging";
import {
  StorageKey,
  getStorage,
  normalizeFacebookSettings,
} from "~/lib/storage-items";

import type { FacebookSettings } from "~/types";

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null;
};

const TOAST_DURATION_MS = 3000;

const showToast = (message: string) => {
  const container = document.body ?? document.documentElement;
  if (!container) return;

  const toast = document.createElement("div");
  toast.textContent = message;
  Object.assign(toast.style, {
    position: "fixed",
    bottom: "100px",
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: "2147483647",
    padding: "10px 20px",
    borderRadius: "8px",
    background: "rgba(0, 0, 0, 0.8)",
    color: "#fff",
    fontSize: "14px",
    fontFamily: "system-ui, sans-serif",
    fontWeight: "500",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.3)",
    opacity: "0",
    transition: "opacity 0.2s ease",
    pointerEvents: "none",
  });

  container.appendChild(toast);
  requestAnimationFrame(() => {
    toast.style.opacity = "1";
  });

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.addEventListener("transitionend", () => toast.remove(), {
      once: true,
    });
  }, TOAST_DURATION_MS);
};

const toFacebookPageConfig = (
  settings: Partial<FacebookSettings> | null | undefined,
): FacebookPageConfig => {
  const normalizedSettings = normalizeFacebookSettings(settings);

  return {
    reactions: normalizedSettings.customStoryReactions,
    blockSeen: normalizedSettings.hideReadReceipts,
    blockTyping: normalizedSettings.hideTypingIndicator,
    blockSeenStory: normalizedSettings.hideStoryViews,
    downloadVideos: normalizedSettings.downloadVideos,
    showStoryReactions: normalizedSettings.showStoryReactions,
  };
};

const postFacebookConfig = (settings: Partial<FacebookSettings> | null) => {
  const message = facebookSetConfigMessageSchema.parse({
    type: FacebookBridgeEvent.SET_CONFIG,
    payload: toFacebookPageConfig(settings),
  });

  window.postMessage(message, window.location.origin);
};

const handleWindowMessage = (event: MessageEvent) => {
  if (event.source !== window) return;
  if (!isRecord(event.data)) return;

  const downloadMessage = facebookDownloadVideoMessageSchema.safeParse(
    event.data,
  );

  if (downloadMessage.success) {
    void sendMessage("download-facebook-video", {
      url: downloadMessage.data.payload,
    }).catch(() => undefined);
    return;
  }

  const storyReactionMessage =
    facebookStoryReactionSuccessMessageSchema.safeParse(event.data);

  if (storyReactionMessage.success) {
    showToast(`Reacted ${storyReactionMessage.data.payload.emoji} to story`);
  }
};

export const startFacebookIsolatedWorld = () => {
  const facebookSettings = getStorage(StorageKey.FACEBOOK_SETTINGS);

  void facebookSettings.getValue().then((settings) => {
    postFacebookConfig(settings);
  });

  const unwatchSettings = facebookSettings.watch((settings) => {
    postFacebookConfig(settings);
  });

  window.addEventListener("message", handleWindowMessage);

  return () => {
    unwatchSettings();
    window.removeEventListener("message", handleWindowMessage);
  };
};
