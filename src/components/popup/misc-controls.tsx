import { Download, MessageSquareText, Puzzle, SmilePlus } from "lucide-react";
import { Suspense, lazy, memo, useCallback, useState } from "react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { Switch } from "~/components/ui/switch";
import { useI18n } from "~/lib/i18n";
import { StorageKey, useStorage } from "~/lib/storage";
import { cn } from "~/lib/utils";
import { Platform } from "~/types";

import type { PrivacySettings } from "~/types";

const LazyEmojiPicker = lazy(() => import("emoji-picker-react"));
const REACTION_SLOT_IDS = [
  "reaction-slot-1",
  "reaction-slot-2",
  "reaction-slot-3",
  "reaction-slot-4",
  "reaction-slot-5",
] as const;

export const MiscControls = memo(() => {
  const { t } = useI18n();
  const { data: platform } = useStorage(StorageKey.PLATFORM);
  const isFacebook = platform === Platform.FACEBOOK;

  const storageKey = isFacebook
    ? StorageKey.FACEBOOK_SETTINGS
    : StorageKey.INSTAGRAM_SETTINGS;

  const { data: settings, set: setSettings } = useStorage(storageKey);
  const facebookStorage = useStorage(StorageKey.FACEBOOK_SETTINGS);
  const facebookSettings = facebookStorage.data;
  const setFacebookSettings = facebookStorage.set;

  const [activeSlot, setActiveSlot] = useState<number | null>(null);

  const isStoryReactionsEnabled = facebookSettings.showStoryReactions;
  const reactions = facebookSettings.customStoryReactions.slice(0, 5);
  const slots = REACTION_SLOT_IDS.map((_, index) => reactions[index] ?? "+");

  const updateSetting = useCallback(
    (key: keyof PrivacySettings, value: boolean) => {
      setSettings({
        ...settings,
        [key]: value,
      });
    },
    [settings, setSettings],
  );

  const handleStoryToggle = useCallback(
    (checked: boolean) => {
      setFacebookSettings({
        ...facebookSettings,
        showStoryReactions: checked,
      });

      if (!checked) {
        setActiveSlot(null);
      }
    },
    [facebookSettings, setFacebookSettings],
  );

  const handleEmojiSelect = useCallback(
    (emojiData: { emoji: string }) => {
      if (activeSlot === null) return;

      const updated = [...reactions];

      while (updated.length <= activeSlot) {
        updated.push("😀");
      }

      updated[activeSlot] = emojiData.emoji;

      setFacebookSettings({
        ...facebookSettings,
        customStoryReactions: updated,
      });
      setActiveSlot(null);
    },
    [activeSlot, reactions, facebookSettings, setFacebookSettings],
  );

  return (
    <div
      id="misc-controls"
      className="glass-card shadow-ambient flex w-full flex-col px-4 py-2"
    >
      <div className="mb-1 flex items-center gap-2">
        <Puzzle className="size-[18px] text-primary" strokeWidth={2} />
        <h2 className="font-heading text-xs font-bold text-foreground">
          {t("miscellaneous")}
        </h2>
      </div>

      <div className="flex items-center gap-3 py-1.5">
        <div className="flex size-8 shrink-0 items-center justify-center text-muted-foreground">
          <Download className="size-[18px]" strokeWidth={1.8} />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[13px] font-medium text-foreground">
            {t("downloadVideos")}
          </span>
          <span className="text-[11px] leading-relaxed text-muted-foreground">
            {t("downloadVideosDescription")}
          </span>
        </div>

        <div className="ml-2 shrink-0">
          <Switch
            id="switch-download-videos"
            checked={settings.downloadVideos}
            onCheckedChange={(checked) =>
              updateSetting("downloadVideos", checked)
            }
          />
        </div>
      </div>

      {isFacebook && (
        <>
          <Separator className="bg-border/60" />
          <div className="flex items-center gap-3 py-1.5">
            <div className="flex size-8 shrink-0 items-center justify-center text-muted-foreground">
              <MessageSquareText className="size-[18px]" strokeWidth={1.8} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <label
                htmlFor="switch-keep-unsent-messages"
                className="text-[13px] font-medium text-foreground"
              >
                {t("keepUnsentMessages")}
              </label>
              <span
                id="keep-unsent-description"
                className="text-[11px] leading-relaxed text-muted-foreground"
              >
                {t("keepUnsentMessagesDescription")}
              </span>
            </div>
            <Switch
              id="switch-keep-unsent-messages"
              aria-describedby="keep-unsent-description"
              checked={facebookSettings.keepUnsentMessages}
              onCheckedChange={(checked) =>
                setFacebookSettings({
                  ...facebookSettings,
                  keepUnsentMessages: checked,
                  unsentMessageEpoch: checked
                    ? facebookSettings.unsentMessageEpoch
                    : Math.max(
                        Date.now(),
                        facebookSettings.unsentMessageEpoch + 1,
                      ),
                })
              }
            />
          </div>
          <Separator className="bg-border/60" />

          <div className="flex items-center gap-3 py-1.5">
            <div className="flex size-8 shrink-0 items-center justify-center text-muted-foreground">
              <SmilePlus className="size-[18px]" strokeWidth={1.8} />
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[13px] font-medium text-foreground">
                {t("customStoryReactions")}
              </span>
              <span className="text-[11px] leading-relaxed text-muted-foreground">
                {t("customStoryReactionsDescription")}
              </span>
            </div>

            <div className="ml-2 shrink-0">
              <Switch
                id="switch-story-reactions"
                checked={isStoryReactionsEnabled}
                onCheckedChange={handleStoryToggle}
              />
            </div>
          </div>

          {isStoryReactionsEnabled && (
            <div className="flex w-full gap-2 pb-1">
              {slots.map((emoji, index) => (
                <Popover
                  key={REACTION_SLOT_IDS[index]}
                  open={activeSlot === index}
                  onOpenChange={(open) => setActiveSlot(open ? index : null)}
                >
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className={cn(
                        "flex flex-1 items-center justify-center rounded-lg bg-secondary/80 py-2.5 text-lg transition-all hover:bg-secondary",
                        activeSlot === index &&
                          "ring-2 ring-primary ring-offset-1 ring-offset-background",
                      )}
                    >
                      {emoji}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    side="bottom"
                    align="center"
                    sideOffset={8}
                    className="w-auto border-none p-0"
                  >
                    <Suspense fallback={null}>
                      <LazyEmojiPicker
                        onEmojiClick={handleEmojiSelect}
                        previewConfig={{ showPreview: false }}
                        skinTonesDisabled
                        width={328}
                        height={350}
                      />
                    </Suspense>
                  </PopoverContent>
                </Popover>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
});

MiscControls.displayName = "MiscControls";
