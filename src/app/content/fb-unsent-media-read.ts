import {
  UNSENT_MEDIA_MAX_BYTES,
  encodeUnsentMedia,
  getUnsentMediaTag,
} from "~/lib/facebook-unsent-media";
import { getRequire, isFunction, isRecord } from "./hijack-core";

export type UnsentMediaSource = { name: string; size?: number } & (
  | { hash: string }
  | { urls: string[]; mime?: string }
);

export const isUnsentMediaUrl = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length > 8192) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      /(^|\.)(fbcdn\.net|fbsbx\.com|facebook\.com|messenger\.com)$/.test(
        url.hostname,
      )
    );
  } catch {
    return false;
  }
};

const readUrl = async (
  url: string,
  isCurrent: () => boolean,
  hint?: string,
) => {
  if (!isUnsentMediaUrl(url) || !isCurrent()) return;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
    if (
      !isCurrent() ||
      !response.ok ||
      (response.url && !isUnsentMediaUrl(response.url)) ||
      Number(response.headers.get("content-length")) > UNSENT_MEDIA_MAX_BYTES
    )
      return;
    reader = response.body?.getReader();
    if (!reader) return;
    const chunks: BlobPart[] = [];
    let size = 0;
    while (isCurrent()) {
      const part = await reader.read();
      if (part.done) {
        const rawMime =
          response.headers
            .get("content-type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() ?? "";
        let mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(rawMime)
          ? rawMime
          : "application/octet-stream";
        if (
          mime === "application/octet-stream" &&
          hint &&
          getUnsentMediaTag(hint) !== "a"
        )
          mime = hint;
        return new Blob(chunks, { type: mime });
      }
      size += part.value.byteLength;
      if (size > UNSENT_MEDIA_MAX_BYTES) return;
      chunks.push(new Uint8Array(part.value));
    }
  } finally {
    window.clearTimeout(timer);
    await reader?.cancel().catch(() => undefined);
    controller.abort();
  }
};

export const readUnsentDeletedMedia = async (
  media: UnsentMediaSource,
  isCurrent: () => boolean,
) => {
  for (let attempt = 0; attempt < 3 && isCurrent(); attempt++) {
    try {
      let value: unknown;
      if ("urls" in media) {
        const urls = media.urls.filter(isUnsentMediaUrl).slice(0, 2);
        if (!urls.length) return;
        value = await readUrl(
          urls[attempt % urls.length] as string,
          isCurrent,
          media.mime,
        );
      } else {
        const bridge = getRequire()?.("MAWBridgeSendAndReceive");
        const hashes = getRequire()?.("WAHashUtils");
        if (
          !isRecord(bridge) ||
          !isFunction(bridge.sendAndReceive) ||
          !isRecord(hashes) ||
          !isFunction(hashes.stringToPlaintextHash)
        )
          return;
        value = await bridge.sendAndReceive(
          "backend",
          "getBlobDataUrlByPlaintextHash",
          {
            description: "kiri-unsent-deleted-media",
            plaintextHash: hashes.stringToPlaintextHash(media.hash),
          },
        );
      }
      if (!isCurrent()) return;
      if (value instanceof Blob && value.size > UNSENT_MEDIA_MAX_BYTES) return;
      // CDN renditions can differ from the original upload's size.
      let sizeMatches =
        "urls" in media ||
        !media.size ||
        (value instanceof Blob && value.size === media.size);
      if (
        !sizeMatches &&
        value instanceof Blob &&
        value.size > 0 &&
        "hash" in media &&
        /^[A-Za-z0-9_-]{43}$/.test(media.hash)
      ) {
        // Mobile metadata may describe a different size than the hashed payload.
        const digest = await crypto.subtle.digest(
          "SHA-256",
          await value.arrayBuffer(),
        );
        const hash = btoa(String.fromCharCode(...new Uint8Array(digest)))
          .replace(/=/g, "")
          .replace(/\+/g, "-")
          .replace(/\//g, "_");
        sizeMatches = hash === media.hash;
      }
      if (!isCurrent()) return;
      if (value instanceof Blob && value.size > 0 && sizeMatches) {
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
