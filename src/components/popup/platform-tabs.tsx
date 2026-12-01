import { memo } from "react";
import { siFacebook, siInstagram } from "simple-icons";

import {
  TabsList,
  TabsTrigger,
} from "~/components/animate-ui/components/animate/tabs";
import { Platform } from "~/types";

const platforms = [
  {
    id: Platform.FACEBOOK,
    label: "Facebook",
    icon: siFacebook,
    color: "#0866FF",
  },
  {
    id: Platform.INSTAGRAM,
    label: "Instagram",
    icon: siInstagram,
    color: "#FF0069",
  },
] as const;

export const PlatformTabs = memo(
  ({ activePlatform }: { activePlatform: Platform }) => {
    return (
      <div
        id="platform-tabs"
        className="glass-card shadow-ambient w-full shrink-0 !rounded-full p-1"
      >
        <TabsList
          className="flex w-full !rounded-full bg-transparent p-0"
          highlightClassName="!rounded-full"
        >
          {platforms.map((platform) => {
            const isActive = activePlatform === platform.id;

            return (
              <TabsTrigger
                key={platform.id}
                id={`tab-${platform.id}`}
                value={platform.id}
                className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium data-[state=active]:bg-white data-[state=active]:text-foreground data-[state=active]:shadow-sm text-muted-foreground hover:text-foreground"
              >
                <svg
                  role="img"
                  aria-label={platform.label}
                  viewBox="0 0 24 24"
                  className="size-4 shrink-0"
                  fill={isActive ? platform.color : "currentColor"}
                >
                  <path d={platform.icon.path} />
                </svg>
                {platform.label}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>
    );
  },
);

PlatformTabs.displayName = "PlatformTabs";
