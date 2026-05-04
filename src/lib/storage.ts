import { useEffect, useState } from "react";
import {
  StorageKey,
  getStorage,
  hasLegacyInstagramSettingsFields,
  normalizeFacebookSettings,
  normalizeInstagramSettings,
} from "~/lib/storage-items";
import type { WxtStorageItem } from "#imports";

import type { StorageValue } from "~/lib/storage-items";
import type { FacebookSettings, InstagramSettings } from "~/types";

export { StorageKey, getStorage } from "~/lib/storage-items";
export type { StorageValue } from "~/lib/storage-items";

const normalizeStorageValue = <K extends StorageKey>(
  key: K,
  data: StorageValue<K>,
) => {
  if (key === StorageKey.FACEBOOK_SETTINGS) {
    return normalizeFacebookSettings(
      data as Partial<FacebookSettings>,
    ) as StorageValue<K>;
  }

  if (key === StorageKey.INSTAGRAM_SETTINGS) {
    return normalizeInstagramSettings(
      data as Partial<InstagramSettings>,
    ) as StorageValue<K>;
  }

  return data;
};

export const useStorage = <K extends StorageKey>(key: K) => {
  const item = getStorage(key) as unknown as WxtStorageItem<
    StorageValue<K>,
    Record<string, unknown>
  >;
  const [value, setValue] = useState<StorageValue<K> | null>(null);

  useEffect(() => {
    const unwatch = item.watch((value) => {
      const normalizedValue = normalizeStorageValue(key, value);

      setValue(normalizedValue);

      if (
        key === StorageKey.INSTAGRAM_SETTINGS &&
        hasLegacyInstagramSettingsFields(value)
      ) {
        void item.setValue(normalizedValue);
      }
    });

    return () => {
      unwatch();
    };
  }, [item, key]);

  useEffect(() => {
    (async () => {
      const value = await item.getValue();
      const normalizedValue = normalizeStorageValue(key, value);

      setValue(normalizedValue);

      if (
        key === StorageKey.INSTAGRAM_SETTINGS &&
        hasLegacyInstagramSettingsFields(value)
      ) {
        void item.setValue(normalizedValue);
      }
    })();
  }, [item, key]);

  const remove = () => {
    void item.removeValue();
  };

  const set = (value: StorageValue<K>) => {
    void item.setValue(value);
  };

  const data = value ?? normalizeStorageValue(key, item.fallback);

  return { data, remove, set };
};
