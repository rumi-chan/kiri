import { defineContentScript } from "#imports";

import { startFacebookIsolatedWorld } from "./content/fb-isolated";
import { FACEBOOK_MATCHES } from "./content/matches";

export default defineContentScript({
  matches: FACEBOOK_MATCHES,
  runAt: "document_start",
  world: "ISOLATED",
  main(ctx) {
    const cleanup = startFacebookIsolatedWorld();
    ctx.onInvalidated(cleanup);
  },
});
