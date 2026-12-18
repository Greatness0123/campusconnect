export const MAX_ANNOUNCEMENT_LENGTH = 280;

/**
 * Parse the stored `message` column into an array of non-empty messages.
 * Supports both legacy plain strings and JSON-encoded string arrays.
 */
export function parseAnnouncementMessages(raw: string | null | undefined): string[] {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return [];

  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean);
      }
    } catch {
      // Fall back to treating it as a plain string
    }
  }

  return [trimmed];
}

/**
 * Serialize 1 or more messages for storage in the existing `message` text column.
 * Single messages are stored as plain strings for backwards compatibility.
 */
export function serializeAnnouncementMessages(messages: string[]): string {
  const cleaned = messages.map((msg) => msg.trim()).filter(Boolean);
  if (cleaned.length === 0) return "";
  if (cleaned.length === 1) return cleaned[0];
  return JSON.stringify(cleaned);
}
