import tailwindcss from "@tailwindcss/vite";
import { type WxtViteConfig, defineConfig } from "wxt";

import { FACEBOOK_MATCHES, INSTAGRAM_MATCHES } from "./src/app/content/matches";

export default defineConfig({
  manifest: () => ({
    name: "__MSG_extensionName__",
    description: "__MSG_extensionDescription__",
    default_locale: "en",
    permissions: ["storage", "downloads"],
    host_permissions: [...FACEBOOK_MATCHES, ...INSTAGRAM_MATCHES],
  }),
  srcDir: "src",
  entrypointsDir: "app",
  outDir: "build",
  modules: ["@wxt-dev/module-react", "@wxt-dev/auto-icons"],
  imports: false,
  vite: () =>
    ({
      plugins: [tailwindcss()],
    }) as WxtViteConfig,
  webExt: {
    chromiumArgs: ["--disable-features=DisableLoadExtensionCommandLineSwitch"],
  },
});
