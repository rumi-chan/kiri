import { z } from "zod";

import {
  FacebookBridgeEvent,
  InstagramBridgeEvent,
} from "~/app/content/bridge-events";
import { isDownloadableVideoUrl } from "~/lib/downloads";
import {
  unsentMessageResultSchema,
  unsentPageRequestSchema,
} from "~/lib/facebook-unsent-messages";

const reactionSchema = z.string().trim().min(1);
const downloadableVideoUrlSchema = z
  .string()
  .refine(isDownloadableVideoUrl, "Expected a downloadable mp4 URL.");

export const facebookPageConfigSchema = z.object({
  reactions: z.array(reactionSchema).max(12),
  blockSeen: z.boolean(),
  blockTyping: z.boolean(),
  blockSeenStory: z.boolean(),
  downloadVideos: z.boolean(),
  showStoryReactions: z.boolean(),
  keepUnsentMessages: z.boolean().default(false),
  unsentMessageEpoch: z.number().int().nonnegative().default(0),
});

export const instagramPageConfigSchema = z.object({
  blockSeen: z.boolean(),
  blockTyping: z.boolean(),
  blockSeenStory: z.boolean(),
  downloadVideos: z.boolean(),
});

export const downloadVideoRequestSchema = z.object({
  url: downloadableVideoUrlSchema,
});

export const storyReactionSuccessPayloadSchema = z.object({
  emoji: reactionSchema,
  storyId: z.string().trim().min(1),
});

export const facebookSetConfigMessageSchema = z.object({
  type: z.literal(FacebookBridgeEvent.SET_CONFIG),
  payload: facebookPageConfigSchema,
});

export const facebookUnsentRequestMessageSchema = z.object({
  type: z.literal(FacebookBridgeEvent.UNSENT_REQUEST),
  payload: unsentPageRequestSchema,
});

export const facebookUnsentCacheChangedMessageSchema = z.object({
  type: z.literal(FacebookBridgeEvent.UNSENT_CACHE_CHANGED),
  payload: unsentMessageResultSchema.pick({ accountId: true }),
});

export const facebookDownloadVideoMessageSchema = z.object({
  type: z.literal(FacebookBridgeEvent.DOWNLOAD_VIDEO),
  payload: downloadableVideoUrlSchema,
});

export const facebookStoryReactionSuccessMessageSchema = z.object({
  type: z.literal(FacebookBridgeEvent.STORY_REACTION_SUCCESS),
  payload: storyReactionSuccessPayloadSchema,
});

export const instagramSetConfigMessageSchema = z.object({
  type: z.literal(InstagramBridgeEvent.SET_CONFIG),
  payload: instagramPageConfigSchema,
});

export const instagramDownloadVideoMessageSchema = z.object({
  type: z.literal(InstagramBridgeEvent.DOWNLOAD_VIDEO),
  payload: downloadableVideoUrlSchema,
});

export type FacebookPageConfig = z.infer<typeof facebookPageConfigSchema>;
export type InstagramPageConfig = z.infer<typeof instagramPageConfigSchema>;
export type DownloadVideoRequest = z.infer<typeof downloadVideoRequestSchema>;
export type StoryReactionSuccessPayload = z.infer<
  typeof storyReactionSuccessPayloadSchema
>;
