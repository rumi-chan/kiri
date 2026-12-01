import { defineExtensionMessaging } from "@webext-core/messaging";
import type { DownloadVideoRequest } from "~/app/content/bridge-contracts";
import type { UnsentPageRequest } from "~/lib/facebook-unsent-messages";

interface DownloadVideoSuccess {
  ok: true;
}

interface DownloadVideoFailure {
  ok: false;
  error: string;
}

type DownloadVideoResponse = DownloadVideoSuccess | DownloadVideoFailure;

interface ProtocolMap {
  "facebook-unsent-message": (request: UnsentPageRequest) => { ok: boolean };
  "download-facebook-video": (
    request: DownloadVideoRequest,
  ) => DownloadVideoResponse | Promise<DownloadVideoResponse>;
  "download-instagram-video": (
    request: DownloadVideoRequest,
  ) => DownloadVideoResponse | Promise<DownloadVideoResponse>;
}

export const { onMessage, sendMessage } =
  defineExtensionMessaging<ProtocolMap>();
