import { ChallengeIcon } from "@/components/ChallengeIcon";
import { ACCENT_COLOR_PRESETS } from "@/lib/colorPalette";

export function ChallengeCoverPlaceholder({ challengeId, size, caption }: { challengeId: string; size: number; caption?: string }) {
  // The generated challenge ID gives each cover a stable palette choice.
  let hash = 2166136261;
  for (let index = 0; index < challengeId.length; index += 1) {
    hash = Math.imul(hash ^ challengeId.charCodeAt(index), 16777619);
  }
  const swatch = ACCENT_COLOR_PRESETS[(hash >>> 0) % ACCENT_COLOR_PRESETS.length];
  return <span className="kercad-challenge-cover-placeholder" style={{
    backgroundColor: `color-mix(in srgb, ${swatch} 23%, white)`,
    color: `color-mix(in srgb, ${swatch} 72%, black)`,
  }}>
    <ChallengeIcon size={size} />
    {caption}
  </span>;
}
