import { ClockFading, EyeOff, Ghost, Keyboard } from "lucide-react";
import { memo, useCallback } from "react";

import { Separator } from "~/components/ui/separator";
import { Switch } from "~/components/ui/switch";
import { useI18n } from "~/lib/i18n";
import { StorageKey, useStorage } from "~/lib/storage";
import { Platform } from "~/types";

import type { PrivacySettings } from "~/types";

interface PrivacyToggleProps {
  readonly id: string;
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly description: string;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly showSeparator?: boolean;
}

const PrivacyToggle = memo<PrivacyToggleProps>(
  ({
    id,
    icon,
    title,
    description,
    checked,
    onCheckedChange,
    showSeparator = true,
  }) => {
    return (
      <>
        <div className="flex items-center gap-3 py-1.5">
          <div className="flex size-8 shrink-0 items-center justify-center text-muted-foreground">
            {icon}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[13px] font-medium text-foreground">
              {title}
            </span>
            <span className="text-[11px] leading-relaxed text-muted-foreground">
              {description}
            </span>
          </div>

          <div className="ml-2 shrink-0">
            <Switch
              id={id}
              checked={checked}
              onCheckedChange={onCheckedChange}
            />
          </div>
        </div>
        {showSeparator && <Separator className="bg-border/60" />}
      </>
    );
  },
);

PrivacyToggle.displayName = "PrivacyToggle";

export const PrivacyControls = memo(() => {
  const { t } = useI18n();
  const { data: platform } = useStorage(StorageKey.PLATFORM);
  const storageKey =
    platform === Platform.INSTAGRAM
      ? StorageKey.INSTAGRAM_SETTINGS
      : StorageKey.FACEBOOK_SETTINGS;

  const { data: settings, set: setSettings } = useStorage(storageKey);

  const updateSetting = useCallback(
    (key: keyof PrivacySettings, value: boolean) => {
      setSettings({
        ...settings,
        [key]: value,
      });
    },
    [settings, setSettings],
  );

  return (
    <div
      id="privacy-controls"
      className="glass-card shadow-ambient flex w-full flex-col px-4 py-2"
    >
      {/* Section Header */}
      <div className="mb-1 flex items-center gap-2">
        <Ghost className="size-[18px] text-primary" strokeWidth={2} />
        <h2 className="font-heading text-xs font-bold text-foreground">
          {t("ghostMode")}
        </h2>
      </div>

      <PrivacyToggle
        id="switch-hide-read-receipts"
        icon={<EyeOff className="size-[18px]" strokeWidth={1.8} />}
        title={t("blockSeen")}
        description={t("blockSeenDescription")}
        checked={settings.hideReadReceipts}
        onCheckedChange={(checked) =>
          updateSetting("hideReadReceipts", checked)
        }
      />

      <PrivacyToggle
        id="switch-hide-typing-indicator"
        icon={<Keyboard className="size-[18px]" strokeWidth={1.8} />}
        title={t("blockTyping")}
        description={t("blockTypingDescription")}
        checked={settings.hideTypingIndicator}
        onCheckedChange={(checked) =>
          updateSetting("hideTypingIndicator", checked)
        }
      />

      <PrivacyToggle
        id="switch-hide-story-views"
        icon={<ClockFading className="size-[18px]" strokeWidth={1.8} />}
        title={t("blockStorySeen")}
        description={t("blockStorySeenDescription")}
        checked={settings.hideStoryViews}
        onCheckedChange={(checked) => updateSetting("hideStoryViews", checked)}
        showSeparator={false}
      />
    </div>
  );
});

PrivacyControls.displayName = "PrivacyControls";
