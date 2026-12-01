import {
  UNSENT_MEDIA_MAX_BYTES,
  encodeUnsentMedia,
} from "~/lib/facebook-unsent-media";
import type { UnsentDeleteCandidate } from "./fb-unsent-delete";
import { getRequire, isFunction, isRecord } from "./hijack-core";

export const readUnsentDeletedMedia = async (
  media: NonNullable<UnsentDeleteCandidate["media"]>,
  isCurrent: () => boolean,
) => {
  for (let attempt = 0; attempt < 3 && isCurrent(); attempt++) {
    try {
      const bridge = getRequire()?.("MAWBridgeSendAndReceive");
      const hashes = getRequire()?.("WAHashUtils");
      if (
        !isRecord(bridge) ||
        !isFunction(bridge.sendAndReceive) ||
        !isRecord(hashes) ||
        !isFunction(hashes.stringToPlaintextHash)
      )
        return;
      const value = await bridge.sendAndReceive(
        "backend",
        "getBlobDataUrlByPlaintextHash",
        {
          description: "kiri-unsent-deleted-media",
          plaintextHash: hashes.stringToPlaintextHash(media.hash),
        },
      );
      if (!isCurrent()) return;
      if (value instanceof Blob && value.size > UNSENT_MEDIA_MAX_BYTES) return;
      if (
        value instanceof Blob &&
        value.size > 0 &&
        (!media.size || value.size === media.size)
      ) {
        const mime =
          value.type.split(";")[0]?.trim() || "application/octet-stream";
        const blob =
          value.type === mime ? value : new Blob([value], { type: mime });
        const result = await encodeUnsentMedia(
          {
            id: crypto.randomUUID(),
            name: media.name.replace(/[\\/\0]/g, "_").slice(0, 255) || "Media",
            mime,
            size: blob.size,
          },
          blob,
        );
        return isCurrent() ? result : undefined;
      }
    } catch {
      // The client may have discarded the bytes before this tab receives revoke.
    }
    if (attempt < 2 && isCurrent())
      await new Promise((resolve) =>
        window.setTimeout(resolve, 500 * 2 ** attempt),
      );
  }
};
