import { describe, expect, it } from "vitest";

import {
  DEFAULT_FACEBOOK_SETTINGS,
  DEFAULT_INSTAGRAM_SETTINGS,
  hasLegacyInstagramSettingsFields,
  normalizeFacebookSettings,
  normalizeInstagramSettings,
} from "~/lib/settings";

describe("settings", () => {
  it("does not opt existing Facebook users into retaining messages", () => {
    expect(
      normalizeFacebookSettings({ showStoryReactions: true })
        .keepUnsentMessages,
    ).toBe(false);
    expect(
      normalizeFacebookSettings({ keepUnsentMessages: true })
        .keepUnsentMessages,
    ).toBe(true);
  });
  it("fills missing facebook settings with defaults", () => {
    expect(normalizeFacebookSettings(null)).toEqual(DEFAULT_FACEBOOK_SETTINGS);
  });

  it("normalizes facebook reactions by trimming empty values and limiting size", () => {
    const normalized = normalizeFacebookSettings({
      customStoryReactions: [
        "😀",
        "",
        "🔥",
        "😎",
        "🎉",
        "🥳",
        "🤝",
        "✅",
        "👀",
        "💬",
        "📌",
        "🚀",
        "⭐",
      ],
    });

    expect(normalized.customStoryReactions).toEqual([
      "😀",
      "🔥",
      "😎",
      "🎉",
      "🥳",
      "🤝",
      "✅",
      "👀",
      "💬",
      "📌",
      "🚀",
      "⭐",
    ]);
  });

  it("fills missing instagram settings with defaults", () => {
    expect(normalizeInstagramSettings(null)).toEqual(
      DEFAULT_INSTAGRAM_SETTINGS,
    );
  });

  it("detects legacy instagram-only facebook fields", () => {
    expect(
      hasLegacyInstagramSettingsFields({
        showStoryReactions: true,
      }),
    ).toBe(true);
    expect(
      hasLegacyInstagramSettingsFields({
        customStoryReactions: ["😀"],
      }),
    ).toBe(true);
    expect(
      hasLegacyInstagramSettingsFields({
        hideReadReceipts: true,
      }),
    ).toBe(false);
  });
});
