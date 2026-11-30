import { useCallback } from "react";

import { StorageKey, useStorage } from "~/lib/storage";
import { Language } from "~/types";

const messages = {
  [Language.ENGLISH]: {
    languages: "Languages",
    english: "English",
    vietnamese: "Vietnamese",
    ghostMode: "Ghost Mode",
    blockSeen: "Block Seen",
    blockSeenDescription: "Hide read receipts in chats.",
    blockTyping: "Block Typing",
    blockTypingDescription: "Hide the typing indicator in chats.",
    blockStorySeen: "Block Story Seen",
    blockStorySeenDescription: "View stories anonymously.",
    customStoryReactions: "Custom Story Reactions",
    customStoryReactionsDescription: "Use custom emojis for story reactions.",
    miscellaneous: "Miscellaneous",
    keepUnsentMessages: "Keep Unsent Messages",
    keepUnsentMessagesDescription:
      "Save 200 received E2EE texts locally. Previews expire after 7 days; expired data is cleared on use. Turning off clears history.",
    downloadVideos: "Video Downloader",
    downloadVideosDescription: "Add a quick download button to videos.",
  },
  [Language.VIETNAMESE]: {
    languages: "Ngôn ngữ",
    english: "Tiếng Anh",
    vietnamese: "Tiếng Việt",
    ghostMode: "Chế độ ẩn danh",
    blockSeen: "Chặn đã xem",
    blockSeenDescription: "Ngăn người khác biết khi bạn đã đọc tin nhắn.",
    blockTyping: "Chặn đang nhập",
    blockTypingDescription: "Ẩn trạng thái đang nhập trong cuộc trò chuyện.",
    blockStorySeen: "Chặn đã xem tin",
    blockStorySeenDescription: "Xem tin ở chế độ ẩn danh.",
    customStoryReactions: "Thả cảm xúc tin tùy chỉnh",
    customStoryReactionsDescription: "Sử dụng emoji tùy chỉnh để thả tin.",
    miscellaneous: "Khác",
    keepUnsentMessages: "Xem tin nhắn đã gỡ",
    keepUnsentMessagesDescription:
      "Lưu 200 tin text E2EE đã nhận trên máy. Chỉ hiện trong 7 ngày; dọn dữ liệu hết hạn khi dùng. Tắt để xóa bản lưu.",
    downloadVideos: "Tải video",
    downloadVideosDescription: "Thêm nút tải xuống nhanh vào video.",
  },
} as const;

export type MessageKey = keyof (typeof messages)[typeof Language.ENGLISH];

export const SUPPORTED_LANGUAGES = [
  {
    id: Language.ENGLISH,
    labelKey: "english",
  },
  {
    id: Language.VIETNAMESE,
    labelKey: "vietnamese",
  },
] as const satisfies ReadonlyArray<{
  id: Language;
  labelKey: MessageKey;
}>;

export const useI18n = () => {
  const { data: language, set: setLanguage } = useStorage(StorageKey.LANGUAGE);

  const t = useCallback(
    (key: MessageKey) => {
      return messages[language]?.[key] ?? messages[Language.ENGLISH][key];
    },
    [language],
  );

  return {
    language,
    setLanguage,
    t,
  };
};
