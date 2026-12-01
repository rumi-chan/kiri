import { describe, expect, it } from "vitest";

import {
  downloadVideoRequestSchema,
  facebookDownloadVideoMessageSchema,
  facebookSetConfigMessageSchema,
  facebookStoryReactionSuccessMessageSchema,
  facebookUnsentRequestMessageSchema,
  instagramDownloadVideoMessageSchema,
} from "~/app/content/bridge-contracts";
import {
  FacebookBridgeEvent,
  InstagramBridgeEvent,
} from "~/app/content/bridge-events";

describe("bridge contracts", () => {
  it("rejects malformed unsent-message bridge requests", () => {
    expect(
      facebookUnsentRequestMessageSchema.safeParse({
        type: FacebookBridgeEvent.UNSENT_REQUEST,
        payload: {
          kind: "record",
          accountId: "1001",
          threadJid: "1002@msgr",
          messageId: "other@msgr.message",
          text: "hello",
        },
      }).success,
    ).toBe(false);
  });
  it("accepts valid download requests", () => {
    const parsed = downloadVideoRequestSchema.safeParse({
      url: "https://cdn.example.com/video/sample.mp4",
    });

    expect(parsed.success).toBe(true);
  });

  it("rejects invalid download requests", () => {
    const parsed = downloadVideoRequestSchema.safeParse({
      url: "https://cdn.example.com/video/sample.webm",
    });

    expect(parsed.success).toBe(false);
  });

  it("validates facebook bridge payloads", () => {
    expect(
      facebookSetConfigMessageSchema.safeParse({
        type: FacebookBridgeEvent.SET_CONFIG,
        payload: {
          reactions: ["😀", "🔥"],
          blockSeen: true,
          blockTyping: true,
          blockSeenStory: true,
          downloadVideos: true,
          showStoryReactions: true,
        },
      }).success,
    ).toBe(true);

    expect(
      facebookDownloadVideoMessageSchema.safeParse({
        type: FacebookBridgeEvent.DOWNLOAD_VIDEO,
        payload: "https://cdn.example.com/video/sample.mp4",
      }).success,
    ).toBe(true);

    expect(
      facebookStoryReactionSuccessMessageSchema.safeParse({
        type: FacebookBridgeEvent.STORY_REACTION_SUCCESS,
        payload: {
          emoji: "😀",
          storyId: "story-1",
        },
      }).success,
    ).toBe(true);
  });

  it("validates instagram download bridge payloads", () => {
    expect(
      instagramDownloadVideoMessageSchema.safeParse({
        type: InstagramBridgeEvent.DOWNLOAD_VIDEO,
        payload: "https://cdn.example.com/video/sample.mp4",
      }).success,
    ).toBe(true);
  });
});
