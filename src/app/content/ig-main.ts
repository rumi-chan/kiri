import { InstagramBridgeEvent } from "./bridge-events";
import {
  type AnyFunction,
  type FunctionFactoryWrapper,
  applyArgsWrapper,
  applyPrivacyHooks as applyPrivacyHooksCore,
  getReactModule,
  installDefineHijack,
  isRecord,
  patchReactComponent,
  stopEvent,
} from "./hijack-core";

interface KiriInstagramConfig {
  blockSeen: boolean;
  blockTyping: boolean;
  blockSeenStory: boolean;
  downloadVideos: boolean;
}

declare global {
  interface Window {
    __kiriIgConfig?: KiriInstagramConfig;
    __kiriIgMainInstalled?: boolean;
  }
}

const DEFAULT_CONFIG: KiriInstagramConfig = {
  blockSeen: true,
  blockTyping: true,
  blockSeenStory: true,
  downloadVideos: true,
};

const getConfig = (): KiriInstagramConfig => {
  window.__kiriIgConfig = {
    ...DEFAULT_CONFIG,
    ...window.__kiriIgConfig,
  };

  return window.__kiriIgConfig;
};

const mergeConfig = (payload: unknown) => {
  if (!isRecord(payload)) return;

  const currentConfig = getConfig();

  window.__kiriIgConfig = {
    blockSeen:
      typeof payload.blockSeen === "boolean"
        ? payload.blockSeen
        : currentConfig.blockSeen,
    blockTyping:
      typeof payload.blockTyping === "boolean"
        ? payload.blockTyping
        : currentConfig.blockTyping,
    blockSeenStory:
      typeof payload.blockSeenStory === "boolean"
        ? payload.blockSeenStory
        : currentConfig.blockSeenStory,
    downloadVideos:
      typeof payload.downloadVideos === "boolean"
        ? payload.downloadVideos
        : currentConfig.downloadVideos,
  };
};

const handleConfigMessage = (event: MessageEvent) => {
  if (event.source !== window) return;
  if (!isRecord(event.data)) return;
  if (event.data.type !== InstagramBridgeEvent.SET_CONFIG) return;

  mergeConfig(event.data.payload);
};

const functionOverrideWrappers: Record<string, FunctionFactoryWrapper> = {
  useIGDMarkThreadAsRead: (originalFunction) =>
    applyArgsWrapper(
      originalFunction,
      function blockIGMessageSeenWrapper(original, args) {
        const originalCallback = original.apply(this, args) as (
          this: unknown,
          ...args: unknown[]
        ) => unknown;
        return function (this: unknown, ...callbackArgs: unknown[]) {
          if (getConfig().blockSeen) {
            return undefined;
          }
          return originalCallback.apply(this, callbackArgs);
        };
      },
    ),
  LSOptimisticMarkThreadReadV2: (originalFunction) =>
    applyArgsWrapper(
      originalFunction,
      function blockSeenWrapper(original, args) {
        if (getConfig().blockSeen) {
          const finalArg = args[args.length - 1];
          if (isRecord(finalArg) && typeof finalArg.resolve === "function") {
            return finalArg.resolve([]);
          }
          return undefined;
        }
        return original.apply(this, args);
      },
    ),
  IGDMAPISendTypingIndicator: (originalFunction) =>
    applyArgsWrapper(
      originalFunction,
      function blockIGTypingWrapper(original, args) {
        if (getConfig().blockTyping) {
          args[1] = false;
        }
        return original.apply(this, args);
      },
    ),
  usePolarisStoriesV3SeenMutation: (originalFunction) =>
    applyArgsWrapper(
      originalFunction,
      function blockIGStorySeenWrapper(original, args) {
        const originalMutateFn = original.apply(this, args) as (
          this: unknown,
          ...args: unknown[]
        ) => unknown;
        return function (this: unknown, ...mutateArgs: unknown[]) {
          if (getConfig().blockSeenStory) {
            return undefined;
          }
          return originalMutateFn.apply(this, mutateArgs);
        };
      },
    ),
};

const patchVideoDownloader = (
  originalMethod: AnyFunction,
  methodContext: unknown,
  methodArgs: unknown[],
) => {
  const originalComponent = originalMethod.apply(methodContext, methodArgs);
  const config = getConfig();
  const React = getReactModule();

  if (!config.downloadVideos || !React) return originalComponent;

  const firstArg = methodArgs[0];

  if (!isRecord(firstArg)) return originalComponent;

  const hdSrc = typeof firstArg.hdSrc === "string" ? firstArg.hdSrc : undefined;
  const sdSrc = typeof firstArg.sdSrc === "string" ? firstArg.sdSrc : undefined;
  const videoUrl = hdSrc || sdSrc;

  if (!videoUrl) return originalComponent;

  const DownloadButton = () => {
    const [isDownloading, setIsDownloading] = React.useState(false);
    const downloadIcon = React.createElement(
      "svg",
      {
        "aria-hidden": true,
        fill: "none",
        height: 20,
        stroke: "currentColor",
        strokeLinecap: "round",
        strokeLinejoin: "round",
        strokeWidth: 2,
        viewBox: "0 0 24 24",
        width: 20,
      },
      React.createElement("path", {
        d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
      }),
      React.createElement("polyline", { points: "7 10 12 15 17 10" }),
      React.createElement("line", {
        x1: "12",
        x2: "12",
        y1: "15",
        y2: "3",
      }),
    );

    return React.createElement(
      "button",
      {
        "aria-label": isDownloading ? "Downloading video" : "Download video",
        disabled: isDownloading,
        style: {
          alignItems: "center",
          appearance: "none",
          background: "rgba(0,0,0,0.5)",
          border: "none",
          borderRadius: "999px",
          color: "white",
          cursor: isDownloading ? "default" : "pointer",
          display: "flex",
          height: "36px",
          justifyContent: "center",
          lineHeight: 1,
          opacity: isDownloading ? 0.6 : 1,
          padding: 0,
          position: "absolute",
          right: 10,
          top: "calc(25% - 40px)",
          transform: "translateY(-50%)",
          width: "36px",
          zIndex: 9999,
        },
        type: "button",
        onClick: (event: unknown) => {
          stopEvent(event);

          if (isDownloading) return;

          setIsDownloading(true);

          try {
            window.postMessage(
              {
                type: InstagramBridgeEvent.DOWNLOAD_VIDEO,
                payload: videoUrl,
              },
              window.location.origin,
            );
          } finally {
            setIsDownloading(false);
          }
        },
      },
      downloadIcon,
    );
  };

  return React.createElement(
    "div",
    {
      style: {
        height: "100%",
        position: "relative",
      },
    },
    originalComponent,
    React.createElement(DownloadButton, { key: "kiri-ig-download-button" }),
  );
};

const injectUiFeatures = (defineArgs: unknown[]) => {
  patchReactComponent("PolarisVideo.react", defineArgs, patchVideoDownloader);
};

export const startInstagramMainWorld = () => {
  if (window.__kiriIgMainInstalled) return;

  window.__kiriIgMainInstalled = true;
  getConfig();
  window.addEventListener("message", handleConfigMessage);
  installDefineHijack({
    applyPrivacyHooks: (defineArgs) =>
      applyPrivacyHooksCore(defineArgs, functionOverrideWrappers),
    injectUiFeatures,
  });
};
