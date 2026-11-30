export const Platform = {
  FACEBOOK: "facebook",
  INSTAGRAM: "instagram",
} as const;

export const Language = {
  ENGLISH: "en",
  VIETNAMESE: "vi",
} as const;

export interface PrivacySettings {
  hideStoryViews: boolean;
  hideReadReceipts: boolean;
  hideTypingIndicator: boolean;
  downloadVideos: boolean;
}

export interface FacebookSettings extends PrivacySettings {
  keepUnsentMessages: boolean;
  unsentMessageEpoch: number;
  showStoryReactions: boolean;
  customStoryReactions: string[];
}

export type InstagramSettings = PrivacySettings;

export type Platform = (typeof Platform)[keyof typeof Platform];
export type Language = (typeof Language)[keyof typeof Language];
