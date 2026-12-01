import { FacebookBridgeEvent } from "./bridge-events";
import { createFacebookUnsentHooks } from "./fb-unsent";
import {
  type AnyFunction,
  type FunctionFactoryWrapper,
  applyArgsWrapper,
  applyPrivacyHooks as applyPrivacyHooksCore,
  getReactModule,
  getRequire,
  getStringOrNumberValue,
  installDefineHijack,
  isFunction,
  isRecord,
  patchReactComponent,
  stopEvent,
} from "./hijack-core";

interface KiriFacebookConfig {
  reactions: string[];
  blockSeen: boolean;
  blockTyping: boolean;
  blockSeenStory: boolean;
  downloadVideos: boolean;
  showStoryReactions: boolean;
  keepUnsentMessages: boolean;
  unsentMessageEpoch: number;
  uid?: string;
}

declare global {
  interface Window {
    __kiriConfig?: KiriFacebookConfig;
    __kiriMainInstalled?: boolean;
  }
}

const DEFAULT_REACTIONS = ["😭", "😼", "🤍", "🥵", "💩"];
let unsentHooks: ReturnType<typeof createFacebookUnsentHooks> | undefined;

const DEFAULT_CONFIG: KiriFacebookConfig = {
  reactions: DEFAULT_REACTIONS,
  blockSeen: true,
  blockTyping: true,
  blockSeenStory: true,
  downloadVideos: true,
  showStoryReactions: true,
  keepUnsentMessages: false,
  unsentMessageEpoch: 0,
};

const normalizeReactions = (value: unknown, fallback: string[]) => {
  if (!Array.isArray(value)) return fallback;

  const reactions = value
    .filter((reaction): reaction is string => {
      return typeof reaction === "string" && reaction.trim().length > 0;
    })
    .slice(0, 12);

  return reactions.length > 0 ? reactions : fallback;
};

const getCurrentUserId = () => {
  const cookie = document.cookie
    .split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith("c_user="));

  if (!cookie) return undefined;

  return cookie.slice("c_user=".length) || undefined;
};

const getConfig = (): KiriFacebookConfig => {
  window.__kiriConfig = {
    ...DEFAULT_CONFIG,
    ...window.__kiriConfig,
    reactions: normalizeReactions(
      window.__kiriConfig?.reactions,
      DEFAULT_REACTIONS,
    ),
    uid: window.__kiriConfig?.uid ?? getCurrentUserId(),
  };

  return window.__kiriConfig;
};

const mergeConfig = (payload: unknown) => {
  if (!isRecord(payload)) return;

  const currentConfig = getConfig();

  window.__kiriConfig = {
    reactions: normalizeReactions(payload.reactions, currentConfig.reactions),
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
    showStoryReactions:
      typeof payload.showStoryReactions === "boolean"
        ? payload.showStoryReactions
        : currentConfig.showStoryReactions,
    keepUnsentMessages:
      typeof payload.keepUnsentMessages === "boolean"
        ? payload.keepUnsentMessages
        : currentConfig.keepUnsentMessages,
    unsentMessageEpoch:
      typeof payload.unsentMessageEpoch === "number" &&
      Number.isSafeInteger(payload.unsentMessageEpoch) &&
      payload.unsentMessageEpoch >= 0
        ? payload.unsentMessageEpoch
        : currentConfig.unsentMessageEpoch,
    uid: typeof payload.uid === "string" ? payload.uid : currentConfig.uid,
  };
  unsentHooks?.refresh();
};

const handleConfigMessage = (event: MessageEvent) => {
  if (event.source !== window) return;
  if (!isRecord(event.data)) return;
  if (event.data.type !== FacebookBridgeEvent.SET_CONFIG) return;

  mergeConfig(event.data.payload);
};

const getDtsgToken = () => {
  const require = getRequire();
  const initialData = require?.("DTSGInitialData");

  if (isRecord(initialData) && typeof initialData.token === "string") {
    return initialData.token;
  }

  return "";
};

const fetchGraphQL = (docId: string, variables: unknown) => {
  const body = new URLSearchParams();
  body.set("doc_id", docId);
  body.set("variables", JSON.stringify(variables));
  body.set("fb_dtsg", getDtsgToken());
  body.set("server_timestamps", "true");

  return fetch("https://www.facebook.com/api/graphql/", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
};

const isSuccessfulGraphQLResponse = async (response: Response) => {
  if (!response.ok) return false;

  try {
    const text = await response.text();
    const firstJsonLine = text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0);

    if (!firstJsonLine) return false;

    const payload = JSON.parse(firstJsonLine) as unknown;

    if (!isRecord(payload)) return false;

    return payload.errors === undefined && payload.error === undefined;
  } catch {
    return false;
  }
};

const getPlayableVideoUrl = (payload: unknown) => {
  if (!isRecord(payload)) return undefined;

  const data = payload.data;
  if (!isRecord(data)) return undefined;

  const video = data.video;
  if (!isRecord(video)) return undefined;

  if (typeof video.playable_url_quality_hd === "string") {
    return video.playable_url_quality_hd;
  }

  if (typeof video.playable_url === "string") {
    return video.playable_url;
  }

  return undefined;
};

/**
 * Patches MAW modules that export objects or React hooks with named properties.
 *
 * - MAWJobDefinitions: wraps `jobSerializers.markThreadAsRead` to return
 *   `undefined` when blockSeen is true, preventing the job from scheduling.
 *
 * - MAWSecureTypingState: wraps `useOnTypingStateChanged` (a React hook for
 *   E2EE chats). The hook must still be called (React rules of hooks),
 *   but the returned callback is wrapped to no-op when blockTyping is true.
 */
const patchMAWModules = (defineArgs: unknown[]) => {
  const moduleName = defineArgs[0];
  const factory = defineArgs[2];

  if (typeof moduleName !== "string" || !isFunction(factory)) return;

  if (moduleName === "MAWJobDefinitions") {
    defineArgs[2] = new Proxy(factory, {
      apply(target, thisArg, factoryArgs) {
        const result = Reflect.apply(target, thisArg, factoryArgs);

        const exports = factoryArgs[factoryArgs.length - 1];
        if (!isRecord(exports)) return result;

        const jobSerializers = exports.jobSerializers;
        if (
          !isRecord(jobSerializers) ||
          !isFunction(jobSerializers.markThreadAsRead)
        ) {
          return result;
        }

        const originalMarkAsRead =
          jobSerializers.markThreadAsRead as AnyFunction;
        jobSerializers.markThreadAsRead = function patchedMarkThreadAsRead(
          this: unknown,
          ...args: unknown[]
        ) {
          if (getConfig().blockSeen) return undefined;
          return originalMarkAsRead.apply(this, args);
        };

        return result;
      },
    });
    return;
  }

  if (moduleName === "MAWSecureTypingState") {
    defineArgs[2] = new Proxy(factory, {
      apply(target, thisArg, factoryArgs) {
        const result = Reflect.apply(target, thisArg, factoryArgs);

        const exports = factoryArgs[factoryArgs.length - 1];
        if (
          !isRecord(exports) ||
          !isFunction(exports.useOnTypingStateChanged)
        ) {
          return result;
        }

        const originalHook = exports.useOnTypingStateChanged as AnyFunction;
        exports.useOnTypingStateChanged =
          function patchedUseOnTypingStateChanged(
            this: unknown,
            ...hookArgs: unknown[]
          ) {
            // Must call the original hook to satisfy React rules of hooks
            const callback = originalHook.apply(this, hookArgs);

            if (!isFunction(callback)) return callback;

            const originalCallback = callback as AnyFunction;
            return function patchedTypingCallback(
              this: unknown,
              ...callbackArgs: unknown[]
            ) {
              if (getConfig().blockTyping) return undefined;
              return originalCallback.apply(this, callbackArgs);
            };
          };

        return result;
      },
    });
  }
};

const blockSeenFunctionWrapper: FunctionFactoryWrapper = (originalFunction) =>
  applyArgsWrapper(originalFunction, function blockSeenWrapper(original, args) {
    if (getConfig().blockSeen) {
      const finalArg = args[args.length - 1];

      if (isRecord(finalArg) && typeof finalArg.resolve === "function") {
        return finalArg.resolve([]);
      }

      return undefined;
    }

    return original.apply(this, args);
  });

const functionOverrideWrappers: Record<string, FunctionFactoryWrapper> = {
  LSMarkBumpedThreadsSeen: blockSeenFunctionWrapper,
  LSMarkFolderSeen: blockSeenFunctionWrapper,
  LSOptimisticMarkThreadReadV2: blockSeenFunctionWrapper,
  LSSendTypingIndicator: (originalFunction) =>
    applyArgsWrapper(
      originalFunction,
      function blockTypingWrapper(original, args) {
        if (getConfig().blockTyping) {
          args[2] = false;
        }

        return original.apply(this, args);
      },
    ),
  storiesUpdateSeenStateMutation: (originalFunction) =>
    applyArgsWrapper(
      originalFunction,
      function blockStorySeenWrapper(original, args) {
        if (getConfig().blockSeenStory) {
          args[2] = undefined;
        }

        return original.apply(this, args);
      },
    ),
};

const patchStoryReactions = (
  originalMethod: AnyFunction,
  methodContext: unknown,
  methodArgs: unknown[],
) => {
  const originalComponent = originalMethod.apply(methodContext, methodArgs);
  const config = getConfig();

  if (!config.showStoryReactions || config.reactions.length === 0) {
    return originalComponent;
  }

  const React = getReactModule();
  const firstArg = methodArgs[0];

  if (!React || !isRecord(firstArg)) return originalComponent;

  const card = firstArg.card;
  const fragmentOwner = isRecord(card) ? card.__fragmentOwner : undefined;
  const identifier = isRecord(fragmentOwner)
    ? fragmentOwner.identifier
    : undefined;

  if (!identifier) return originalComponent;

  if (!isRecord(originalComponent)) return originalComponent;

  const componentProps = originalComponent.props;

  if (!isRecord(componentProps)) return originalComponent;

  const storyId = getStringOrNumberValue(componentProps.cardID);

  if (!storyId) return originalComponent;

  const EmojiItem = ({ emoji }: { emoji: string }) => {
    const [isLoading, setIsLoading] = React.useState(false);

    return React.createElement(
      "div",
      {
        style: {
          cursor: "pointer",
          fontSize: "24px",
          opacity: isLoading ? 0.5 : 1,
        },
        onClick: async () => {
          if (isLoading) return;

          setIsLoading(true);

          try {
            // thx @monokaijs
            const response = await fetchGraphQL("4826141330837571", {
              input: {
                lightweight_reaction_actions: {
                  offsets: [0],
                  reaction: emoji,
                },
                message: "",
                story_id: storyId,
                story_reply_type: "LIGHT_WEIGHT",
                actor_id: getConfig().uid,
                client_mutation_id: "2",
              },
            });

            const hasReacted = await isSuccessfulGraphQLResponse(response);

            if (!hasReacted) return;

            window.postMessage(
              {
                type: FacebookBridgeEvent.STORY_REACTION_SUCCESS,
                payload: { emoji, storyId },
              },
              window.location.origin,
            );
          } finally {
            setIsLoading(false);
          }
        },
      },
      emoji,
    );
  };

  componentProps.children = [
    React.createElement(
      "div",
      {
        key: "kiri-story-reactions",
        style: {
          alignItems: "center",
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
          background: "rgba(255, 255, 255, 0.12)",
          border: "1px solid rgba(255, 255, 255, 0.18)",
          borderRadius: "999px",
          bottom: "10px",
          boxShadow: "0 4px 16px rgba(0, 0, 0, 0.25)",
          display: "flex",
          gap: "8px",
          justifyContent: "center",
          left: "50%",
          maxWidth: "calc(100% - 40px)",
          padding: "8px 16px",
          position: "absolute",
          transform: "translateX(-50%)",
          width: "max-content",
          zIndex: 99,
        },
      },
      ...config.reactions.map((emoji) =>
        React.createElement(EmojiItem, { emoji, key: emoji }),
      ),
    ),
    componentProps.children,
  ];

  return originalComponent;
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
          right: 20,
          top: "calc(25% - 40px)",
          transform: "translateY(-50%)",
          width: "36px",
          zIndex: 9999,
        },
        type: "button",
        onClick: async (event: unknown) => {
          stopEvent(event);

          if (isDownloading) return;

          const firstArg = methodArgs[0];
          const videoData = isRecord(firstArg) ? firstArg.video : undefined;

          if (!isRecord(videoData)) return;

          const videoId =
            getStringOrNumberValue(videoData.id) ??
            getStringOrNumberValue(videoData.__id);

          if (!videoId) return;

          setIsDownloading(true);

          try {
            // thx @monokaijs
            const response = await fetchGraphQL("5279476072161634", {
              caller: "CHANNEL_VIEW_FROM_PAGE_TIMELINE",
              feedbackSource: 41,
              feedLocation: "TAHOE",
              privacySelectorRenderLocation: "COMET_STREAM",
              renderLocation: "video_channel",
              scale: 1,
              useDefaultActor: false,
              videoID: videoId,
            });
            const text = await response.text();
            const firstLine = text.split("\n")[0];

            if (!firstLine) return;

            const payload = JSON.parse(firstLine) as unknown;
            const videoUrl = getPlayableVideoUrl(payload);

            if (!videoUrl) return;

            window.postMessage(
              {
                type: FacebookBridgeEvent.DOWNLOAD_VIDEO,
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
    React.createElement(DownloadButton, { key: "kiri-download-button" }),
  );
};

const injectUiFeatures = (defineArgs: unknown[]) => {
  patchReactComponent(
    "StoriesSuspenseCard.react",
    defineArgs,
    patchStoryReactions,
  );
  patchReactComponent(
    "VideoPlayerRelay.react",
    defineArgs,
    patchVideoDownloader,
  );
};

export const startFacebookMainWorld = () => {
  if (window.__kiriMainInstalled) return;

  window.__kiriMainInstalled = true;
  getConfig();
  unsentHooks = createFacebookUnsentHooks(
    () => getConfig().keepUnsentMessages,
    () => getConfig().unsentMessageEpoch,
  );
  window.addEventListener("message", handleConfigMessage);
  installDefineHijack({
    applyPrivacyHooks: (defineArgs) => {
      applyPrivacyHooksCore(defineArgs, functionOverrideWrappers);
      patchMAWModules(defineArgs);
      unsentHooks?.patchModules(defineArgs);
    },
    injectUiFeatures,
  });
};
