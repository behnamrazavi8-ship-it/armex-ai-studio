/**
 * Decode an explicitly tagged ASCII Unicode code-point sequence from an
 * environment variable. Untagged values remain unchanged for backwards
 * compatibility. Invalid tagged values fail closed (null).
 *
 * Format: unicode:0628 0647 0646 0627 0645 0020 ...
 */
export function decodeUnicodeEnv(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith("unicode:")) return trimmed;
  const encoded = trimmed.slice("unicode:".length);
  if (!/^[0-9a-fA-F]{4,6}(?: [0-9a-fA-F]{4,6})*$/.test(encoded)) return null;
  const points = encoded.split(" ").map((token) => Number.parseInt(token, 16));
  if (points.some((point) => point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff))) return null;
  return String.fromCodePoint(...points);
}
