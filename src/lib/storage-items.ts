import type { SavedUnsentMessage } from "~/lib/facebook-unsent-messages";
import { Language, Platform } from "~/types";
import type { FacebookSettings, InstagramSettings } from "~/types";
import { type WxtStorageItem, storage as browserStorage } from "#imports";

import {
  DEFAULT_FACEBOOK_SETTINGS,
  DEFAULT_INSTAGRAM_SETTINGS,
} from "~/lib/settings";

export {
  DEFAULT_FACEBOOK_SETTINGS,
  DEFAULT_INSTAGRAM_SETTINGS,
  DEFAULT_PRIVACY_SETTINGS,
  DEFAULT_STORY_REACTIONS,
  hasLegacyInstagramSettingsFields,
  normalizeFacebookSettings,
  normalizeInstagramSettings,
  normalizePrivacySettings,
} from "~/lib/settings";

export const StorageKey = {
  LANGUAGE: "local:language",
  PLATFORM: "local:platform",
  FACEBOOK_SETTINGS: "local:facebook-settings",
  FACEBOOK_UNSENT_MESSAGES: "local:facebook-unsent-messages",
  INSTAGRAM_SETTINGS: "local:instagram-settings",
} as const;

export type StorageKey = (typeof StorageKey)[keyof typeof StorageKey];

const storage = {
  [StorageKey.FACEBOOK_UNSENT_MESSAGES]: browserStorage.defineItem<
    SavedUnsentMessage[]
  >(StorageKey.FACEBOOK_UNSENT_MESSAGES, { fallback: [] }),
  [StorageKey.LANGUAGE]: browserStorage.defineItem<Language>(
    StorageKey.LANGUAGE,
    {
      fallback: Language.ENGLISH,
    },
  ),
  [StorageKey.PLATFORM]: browserStorage.defineItem<Platform>(
    StorageKey.PLATFORM,
    {
      fallback: Platform.FACEBOOK,
    },
  ),
  [StorageKey.FACEBOOK_SETTINGS]: browserStorage.defineItem<FacebookSettings>(
    StorageKey.FACEBOOK_SETTINGS,
    {
      fallback: DEFAULT_FACEBOOK_SETTINGS,
    },
  ),
  [StorageKey.INSTAGRAM_SETTINGS]: browserStorage.defineItem<InstagramSettings>(
    StorageKey.INSTAGRAM_SETTINGS,
    {
      fallback: DEFAULT_INSTAGRAM_SETTINGS,
    },
  ),
} as const;

export type StorageValue<T extends StorageKey> =
  (typeof storage)[T] extends WxtStorageItem<infer V, infer _> ? V : never;

export const getStorage = <K extends StorageKey>(key: K) => {
  return storage[key];
};
