import { defineContentScript } from "#imports";

import { startFacebookMainWorld } from "./content/fb-main";
import { FACEBOOK_MATCHES } from "./content/matches";

export default defineContentScript({
  matches: FACEBOOK_MATCHES,
  runAt: "document_start",
  world: "MAIN",
  main() {
    startFacebookMainWorld();
  },
});
