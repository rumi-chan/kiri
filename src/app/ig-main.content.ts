import { defineContentScript } from "#imports";

import { startInstagramMainWorld } from "./content/ig-main";
import { INSTAGRAM_MATCHES } from "./content/matches";

export default defineContentScript({
  matches: INSTAGRAM_MATCHES,
  runAt: "document_start",
  world: "MAIN",
  main() {
    startInstagramMainWorld();
  },
});
