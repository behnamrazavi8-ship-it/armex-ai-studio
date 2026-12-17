import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export type CloudflareQuotaReservation = {
  reservation_id: string;
  reserved_neurons: number;
  remaining_neurons?: number;
};

export function estimateGlm47FlashNeurons(inputCharacters: number, maxOutputTokens: number): number {
  // Cloudflare's published GLM-4.7-Flash rates: 5,500 neurons/M input
  // tokens and 36,400 neurons/M output tokens. Use chars/3 (not chars/4)
  // plus a 25% buffer for tokenizer variance and request-envelope overhead.
  const inputTokens = Math.ceil(Math.max(0, inputCharacters) / 3);
  const base = inputTokens * 0.0055 + Math.max(0, maxOutputTokens) * 0.0364;
  return Math.max(1, Math.ceil(base * 1.25));
}

export function imageDimensions(bytes: Uint8Array, mime: string): { width: number; height: number } | null {
  if (mime === "image/png" && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset++; continue; }
      const marker = bytes[offset + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (length < 2 || offset + 2 + length > bytes.length) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += 2 + length;
    }
  }

  if (mime === "image/webp" && bytes.length >= 25) {
    const chunk = String.fromCharCode(...bytes.slice(12, 16));
    if (chunk === "VP8X" && bytes.length >= 30) {
      const width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
      const height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
      return { width, height };
    }
    if (chunk === "VP8 " && bytes.length >= 30) {
      const width = ((bytes[26] | (bytes[27] << 8)) & 0x3fff);
      const height = ((bytes[28] | (bytes[29] << 8)) & 0x3fff);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const b1 = bytes[21], b2 = bytes[22], b3 = bytes[23], b4 = bytes[24];
      const width = 1 + (b1 | ((b2 & 0x3f) << 8));
      const height = 1 + ((b2 >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10));
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }
  return null;
}

export function estimateFlux2Klein4bNeurons(images: Array<{ bytes: Uint8Array; mime: string }>): number {
  // Published rate: 5.37 Neurons per 512px input tile and 26.05 per output
  // tile. The editor outputs 1024x768 (four output tiles). Add 25% headroom.
  const safeImages = images.slice(0, 3);
  const inputTiles = safeImages.reduce((sum, image) => {
    const dimensions = imageDimensions(image.bytes, image.mime);
    if (!dimensions) return sum + 280; // fail-safe bound for an unrecognized image header
    return sum + Math.ceil(dimensions.width / 512) * Math.ceil(dimensions.height / 512);
  }, 0);
  const outputTiles = Math.ceil(1024 / 512) * Math.ceil(768 / 512);
  const baseNeurons = inputTiles * 5.37 + outputTiles * 26.05;
  return Math.max(1, Math.ceil(baseNeurons * 1.25));
}

export function estimateFlux1SchnellNeurons(width = 1024, height = 1024, steps = 4): number {
  // Cloudflare published rate: 4.8 Neurons per 512px tile plus 9.6 per
  // inference step. Reserve 25% headroom for billing/shape variance.
  const tiles = Math.ceil(Math.max(1, width) / 512) * Math.ceil(Math.max(1, height) / 512);
  const baseNeurons = tiles * 4.8 + Math.max(1, steps) * 9.6;
  return Math.max(1, Math.ceil(baseNeurons * 1.25));
}

export function reportedCloudflareNeurons(response: Response, payload?: unknown): number | null {
  const headers = ["cf-ai-neurons", "cf-workers-ai-neurons", "x-cf-ai-neurons"];
  for (const name of headers) {
    const raw = response.headers.get(name);
    if (raw && /^\d+(?:\.\d+)?$/.test(raw)) return Math.max(0, Math.ceil(Number(raw)));
  }
  if (payload && typeof payload === "object") {
    const root = payload as Record<string, any>;
    const candidates = [
      root?.usage?.neurons,
      root?.result?.usage?.neurons,
      root?.meta?.usage?.neurons,
    ];
    for (const value of candidates) {
      const n = typeof value === "number" ? value : Number(value);
      if (Number.isFinite(n) && n >= 0) return Math.ceil(n);
    }
  }
  return null;
}

export async function reserveCloudflareAi(
  db: SupabaseClient,
  input: { reservationKey: string; operation: string; model: string; estimatedNeurons: number },
): Promise<{ ok: true; reservation: CloudflareQuotaReservation } | { ok: false; code: string; remaining_neurons?: number }> {
  const { data, error } = await db.rpc("armex_reserve_cloudflare_ai_neurons", {
    p_reservation_key: input.reservationKey,
    p_operation: input.operation,
    p_model: input.model,
    p_estimated_neurons: Math.max(1, Math.ceil(input.estimatedNeurons)),
  });
  if (error) throw new Error("cloudflare_ai_quota_reserve_" + error.code);
  if (!data || typeof data !== "object") throw new Error("cloudflare_ai_quota_reserve_invalid");
  if (data.ok !== true) {
    return { ok: false, code: String(data.code || (data.duplicate ? "duplicate_reservation" : "daily_neuron_quota_exceeded")), remaining_neurons: Number(data.remaining_neurons || 0) };
  }
  return {
    ok: true,
    reservation: {
      reservation_id: String(data.reservation_id),
      reserved_neurons: Number(data.reserved_neurons),
      remaining_neurons: Number(data.remaining_neurons),
    },
  };
}

export async function settleCloudflareAi(
  db: SupabaseClient,
  reservationId: string,
  actualNeurons: number | null,
  source: string,
): Promise<void> {
  const { error } = await db.rpc("armex_settle_cloudflare_ai_neurons", {
    p_reservation_id: reservationId,
    p_actual_neurons: actualNeurons === null ? null : Math.max(0, Math.ceil(actualNeurons)),
    p_accounting_source: source,
  });
  if (error) throw new Error("cloudflare_ai_quota_settle_" + error.code);
}
