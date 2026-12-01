import { z } from "zod";

export const UNSENT_MEDIA_MAX_BYTES = 25 * 1024 * 1024;
export const UNSENT_MEDIA_TOTAL_BYTES = 100 * 1024 * 1024;
export const unsentMediaInfoSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(255),
  mime: z
    .string()
    .max(127)
    .regex(/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/),
  size: z.number().int().positive().max(UNSENT_MEDIA_MAX_BYTES),
});
export const unsentMediaSchema = unsentMediaInfoSchema.extend({
  dataUrl: z.string().max(Math.ceil(UNSENT_MEDIA_MAX_BYTES / 3) * 4 + 160),
});
export type UnsentMedia = z.infer<typeof unsentMediaSchema>;
export type UnsentMediaInfo = z.infer<typeof unsentMediaInfoSchema>;
export interface UnsentMediaStorage {
  get: (id: string) => Promise<Blob | undefined>;
  put: (id: string, blob: Blob) => Promise<void>;
  retain: (ids: string[]) => Promise<void>;
}

export const decodeUnsentMedia = (value: UnsentMedia) => {
  const media = unsentMediaSchema.parse(value);
  const prefix = `data:${media.mime};base64,`;
  if (!media.dataUrl.startsWith(prefix)) throw new Error("Invalid media MIME");
  const encoded = media.dataUrl.slice(prefix.length);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))
    throw new Error("Invalid media bytes");
  const binary = atob(encoded);
  if (binary.length !== media.size) throw new Error("Invalid media size");
  return new Blob([Uint8Array.from(binary, (value) => value.charCodeAt(0))], {
    type: media.mime,
  });
};

export const encodeUnsentMedia = async (
  info: UnsentMediaInfo,
  blob: Blob,
): Promise<UnsentMedia> => {
  unsentMediaInfoSchema.parse(info);
  if (blob.size !== info.size || blob.type !== info.mime)
    throw new Error("Invalid saved media");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32_768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32_768));
  }
  return { ...info, dataUrl: `data:${info.mime};base64,${btoa(binary)}` };
};

export const getUnsentMediaTag = (mime: string) => {
  if (/^image\/(jpeg|png|webp|gif|avif|bmp)$/.test(mime)) return "img";
  if (/^video\/(mp4|webm|ogg)$/.test(mime)) return "video";
  if (/^audio\/(mpeg|mp4|ogg|webm|wav|x-wav|aac|flac)$/.test(mime))
    return "audio";
  return "a";
};

export const createUnsentMediaStorage = (): UnsentMediaStorage => {
  let database: Promise<IDBDatabase> | undefined;
  const open = () => {
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("kiri-unsent-media", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("blobs");
      request.onerror = () => {
        database = undefined;
        reject(request.error);
      };
      request.onblocked = () => {
        database = undefined;
        reject(new Error("Media storage blocked"));
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          database = undefined;
        };
        resolve(request.result);
      };
    });
    return database;
  };
  return {
    get: async (id) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const request = db.transaction("blobs").objectStore("blobs").get(id);
        request.onsuccess = () =>
          resolve(request.result instanceof Blob ? request.result : undefined);
        request.onerror = () => reject(request.error);
      });
    },
    put: async (id, blob) => {
      const db = await open();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction("blobs", "readwrite");
        tx.objectStore("blobs").put(blob, id);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
      });
    },
    retain: async (ids) => {
      const db = await open();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction("blobs", "readwrite");
        const keep = new Set(ids);
        const request = tx.objectStore("blobs").openKeyCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (!keep.has(String(cursor.key)))
            tx.objectStore("blobs").delete(cursor.key);
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
      });
    },
  };
};
