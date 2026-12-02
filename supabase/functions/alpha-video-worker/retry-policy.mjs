// Bounded retries apply only after Alpha has confirmed the generation is ready.
// Never use this policy for POST /generations: an ambiguous POST can be billable.
export const MAX_OUTPUT_DOWNLOAD_ATTEMPTS = 3;

export function outputDownloadRetryDelaySeconds(attempt) {
  if (attempt === 1) return 5;
  if (attempt === 2) return 15;
  return 0;
}

export function isTransientOutputDownloadFailure(error) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/^output_download_http_(408|425|429|5\d\d)$/.test(message)) return true;

  return new Set([
    "provider_output_dns_timeout",
    "provider_output_dns_resolution_failed",
    "provider_output_connect_timeout",
    "provider_output_connect_failed",
    "provider_output_transport_read_failed",
    "provider_output_transport_write_failed",
    "provider_output_transport_stream_error",
    "provider_output_pinned_connect_failed",
    "pinned_http_headers_incomplete",
    "pinned_http_body_length_mismatch",
  ]).has(message);
}
