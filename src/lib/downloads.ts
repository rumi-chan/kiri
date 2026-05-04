export const getDownloadableVideoUrl = (value: unknown) => {
  if (typeof value !== "string") return undefined;

  try {
    const url = new URL(value);
    const isHttpUrl = url.protocol === "https:" || url.protocol === "http:";
    const hasMp4Path = url.pathname.toLowerCase().includes(".mp4");

    return isHttpUrl && hasMp4Path ? value : undefined;
  } catch {
    return undefined;
  }
};

export const isDownloadableVideoUrl = (value: unknown): value is string => {
  return getDownloadableVideoUrl(value) !== undefined;
};
