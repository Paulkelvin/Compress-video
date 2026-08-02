import type { DestinationPreset } from "./types";

export const DESTINATION_PRESETS: DestinationPreset[] = [
  {
    id: "whatsapp",
    label: "WhatsApp",
    description: "Fits WhatsApp's 16 MB limit",
    kind: "size",
    targetSizeMB: 16,
  },
  {
    id: "email",
    label: "Email attachment",
    description: "Fits most inboxes at 20 MB",
    kind: "size",
    targetSizeMB: 20,
  },
  {
    id: "discord",
    label: "Discord",
    description: "Fits Discord's 10 MB limit",
    kind: "size",
    targetSizeMB: 10,
  },
  {
    id: "telegram",
    label: "Telegram",
    description: "Fits Telegram's 45 MB limit",
    kind: "size",
    targetSizeMB: 45,
  },
  {
    id: "instagram",
    label: "Instagram / Reels",
    description: "1080p, sharp for feed and stories",
    kind: "bitrate",
    videoKbps: 4000,
    resolutionCap: "1080p",
  },
  {
    id: "youtube",
    label: "YouTube upload",
    description: "1080p, high quality for upload",
    kind: "bitrate",
    videoKbps: 8000,
    resolutionCap: "1080p",
  },
];

export function getPresetById(id: string): DestinationPreset | undefined {
  return DESTINATION_PRESETS.find((p) => p.id === id);
}
