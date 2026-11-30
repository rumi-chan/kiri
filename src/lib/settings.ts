import type {
  FacebookSettings,
  InstagramSettings,
  PrivacySettings,
} from "~/types";

export const DEFAULT_STORY_REACTIONS = ["😭", "😼", "🤍", "🥵", "💩"];

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  hideStoryViews: true,
  hideReadReceipts: true,
  hideTypingIndicator: true,
  downloadVideos: true,
};

export const DEFAULT_FACEBOOK_SETTINGS: FacebookSettings = {
  ...DEFAULT_PRIVACY_SETTINGS,
  keepUnsentMessages: false,
  unsentMessageEpoch: 0,
  showStoryReactions: true,
  customStoryReactions: DEFAULT_STORY_REACTIONS,
};

export const DEFAULT_INSTAGRAM_SETTINGS: InstagramSettings = {
  ...DEFAULT_PRIVACY_SETTINGS,
};

export const normalizePrivacySettings = (
  settings: Partial<PrivacySettings> | null | undefined,
): PrivacySettings => {
  return {
    hideStoryViews:
      typeof settings?.hideStoryViews === "boolean"
        ? settings.hideStoryViews
        : DEFAULT_PRIVACY_SETTINGS.hideStoryViews,
    hideReadReceipts:
      typeof settings?.hideReadReceipts === "boolean"
        ? settings.hideReadReceipts
        : DEFAULT_PRIVACY_SETTINGS.hideReadReceipts,
    hideTypingIndicator:
      typeof settings?.hideTypingIndicator === "boolean"
        ? settings.hideTypingIndicator
        : DEFAULT_PRIVACY_SETTINGS.hideTypingIndicator,
    downloadVideos:
      typeof settings?.downloadVideos === "boolean"
        ? settings.downloadVideos
        : DEFAULT_PRIVACY_SETTINGS.downloadVideos,
  };
};

export const normalizeFacebookSettings = (
  settings: Partial<FacebookSettings> | null | undefined,
): FacebookSettings => {
  const customStoryReactions = Array.isArray(settings?.customStoryReactions)
    ? settings.customStoryReactions
        .filter((reaction) => reaction.trim().length > 0)
        .slice(0, 12)
    : DEFAULT_STORY_REACTIONS;

  return {
    ...normalizePrivacySettings(settings),
    keepUnsentMessages:
      typeof settings?.keepUnsentMessages === "boolean"
        ? settings.keepUnsentMessages
        : DEFAULT_FACEBOOK_SETTINGS.keepUnsentMessages,
    unsentMessageEpoch:
      typeof settings?.unsentMessageEpoch === "number" &&
      Number.isSafeInteger(settings.unsentMessageEpoch) &&
      settings.unsentMessageEpoch >= 0
        ? settings.unsentMessageEpoch
        : 0,
    showStoryReactions:
      typeof settings?.showStoryReactions === "boolean"
        ? settings.showStoryReactions
        : DEFAULT_FACEBOOK_SETTINGS.showStoryReactions,
    customStoryReactions,
  };
};

export const normalizeInstagramSettings = (
  settings: Partial<InstagramSettings> | null | undefined,
): InstagramSettings => {
  return normalizePrivacySettings(settings);
};

export const hasLegacyInstagramSettingsFields = (value: unknown) => {
  return (
    typeof value === "object" &&
    value !== null &&
    ("showStoryReactions" in value || "customStoryReactions" in value)
  );
};
