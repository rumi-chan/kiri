import { defineContentScript } from "#imports";

import { startInstagramIsolatedWorld } from "./content/ig-isolated";
import { INSTAGRAM_MATCHES } from "./content/matches";

export default defineContentScript({
  matches: INSTAGRAM_MATCHES,
  runAt: "document_start",
  world: "ISOLATED",
  main(ctx) {
    const cleanup = startInstagramIsolatedWorld();
    ctx.onInvalidated(cleanup);
  },
});
