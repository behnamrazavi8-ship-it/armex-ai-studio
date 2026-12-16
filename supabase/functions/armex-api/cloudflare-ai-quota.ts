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

export function estimateFlux2Klein4bNeurons(inputImageCount: number): number {
  // Output is fixed at 1024x768 (four 512px tiles). Input dimensions are not
  // decoded here, so reserve a conservative 1,500 neurons per input image.
  // Analytics reconciliation later replaces this estimate with account totals.
  const count = Math.max(1, Math.min(3, Math.floor(inputImageCount || 1)));
  return count * 1500;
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
