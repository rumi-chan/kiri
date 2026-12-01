import React from "react";
import ReactDOM from "react-dom/client";

import {
  Tabs,
  TabsContent,
  TabsContents,
} from "~/components/animate-ui/components/animate/tabs";
import { Layout } from "~/components/layout/layout";
import { MiscControls } from "~/components/popup/misc-controls";
import { PlatformTabs } from "~/components/popup/platform-tabs";
import { PrivacyControls } from "~/components/popup/privacy-controls";
import { StorageKey, useStorage } from "~/lib/storage";
import { Platform } from "~/types";

const Popup = () => {
  const { data: platform, set: setPlatform } = useStorage(StorageKey.PLATFORM);

  return (
    <Layout>
      <Tabs
        className="min-h-0"
        value={platform}
        onValueChange={(value) => setPlatform(value as Platform)}
      >
        <PlatformTabs activePlatform={platform} />
        <main
          id="popup-settings"
          className="min-h-0 overflow-y-auto overscroll-contain"
        >
          <TabsContents>
            <TabsContent value={Platform.FACEBOOK}>
              {platform === Platform.FACEBOOK && (
                <div className="flex flex-col gap-3">
                  <PrivacyControls />
                  <MiscControls />
                </div>
              )}
            </TabsContent>
            <TabsContent value={Platform.INSTAGRAM}>
              {platform === Platform.INSTAGRAM && (
                <div className="flex flex-col gap-3">
                  <PrivacyControls />
                  <MiscControls />
                </div>
              )}
            </TabsContent>
          </TabsContents>
        </main>
      </Tabs>
    </Layout>
  );
};

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Popup />
  </React.StrictMode>,
);
