export function safeOutputUrl(raw, allowedHosts) {
  if (typeof raw !== "string") throw new Error("provider_output_url_missing");
  let url;
  try { url = new URL(raw); } catch { throw new Error("provider_output_url_invalid"); }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const isIpLiteral = host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  if (url.protocol !== "https:" || url.username || url.password ||
      (url.port !== "" && url.port !== "443") || isIpLiteral ||
      !allowedHosts.has(host)) {
    throw new Error("provider_output_url_rejected");
  }
  return url.toString();
}

/**
 * Follow only HTTPS redirects whose exact destination hostname is allowlisted.
 * @param {string} rawUrl
 * @param {Set<string>} allowedHosts
 * @param {(url: string) => Promise<Response>} fetchPinnedHttps
 * @param {((hostname: string) => void) | null} [onRedirect]
 */
export async function fetchProviderOutput(rawUrl, allowedHosts, fetchPinnedHttps, onRedirect = null) {
  let url = safeOutputUrl(rawUrl, allowedHosts);
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetchPinnedHttps(url);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) {
      await response.body?.cancel().catch(() => {});
      throw new Error("provider_output_redirect_missing_location");
    }
    const next = new URL(location, url);
    const hostname = next.hostname.toLowerCase().replace(/\.$/, "");
    if (typeof onRedirect === "function") onRedirect(hostname);
    await response.body?.cancel().catch(() => {});
    url = safeOutputUrl(next.toString(), allowedHosts);
  }
  throw new Error("provider_output_redirect_limit");
}

/**
 * @param {Response} response
 * @param {number} [maxBytes]
 * @param {((receivedBytes: number, totalBytes: number) => void | Promise<void>) | null} [onProgress]
 */
export async function readBoundedBody(response, maxBytes = 50 * 1024 * 1024, onProgress = null) {
  if (!response.body) throw new Error("provider_output_body_missing");
  const reader = response.body.getReader();
  const chunks = [];
  const declaredLength = Number(response.headers.get("content-length") || 0);
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("video_output_too_large");
      }
      chunks.push(value);
      if (typeof onProgress === "function") await onProgress(total, declaredLength);
    }
  } catch (error) {
    try { await reader.cancel(); } catch { /* best effort */ }
    throw error;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

/**
 * @param {{
 *   rawUrl: string,
 *   allowedHosts: Set<string>,
 *   fetchOutput: (url: string, allowedHosts: Set<string>) => Promise<Response>,
 *   storage: any,
 *   bucket: string,
 *   storagePath: string,
 *   maxBytes?: number,
 *   onProgress?: ((receivedBytes: number, totalBytes: number) => void | Promise<void>) | null,
 *   onStage?: ((stage: string) => void | Promise<void>) | null
 * }} options
 */
export async function fetchAndStoreVerifiedMp4({
  rawUrl, allowedHosts, fetchOutput, storage, bucket, storagePath,
  maxBytes = 50 * 1024 * 1024,
  onProgress = null,
  onStage = null,
}) {
  const validatedUrl = safeOutputUrl(rawUrl, allowedHosts);
  const download = await fetchOutput(validatedUrl, allowedHosts);
  if (download.status !== 200) {
    await download.body?.cancel();
    throw new Error("output_download_http_" + download.status);
  }
  const contentType = (download.headers.get("content-type") || "").split(";")[0].toLowerCase();
  const declaredLength = Number(download.headers.get("content-length") || 0);
  if (declaredLength > maxBytes) {
    await download.body?.cancel();
    throw new Error("video_output_too_large");
  }
  // Alpha may label a genuine MP4 with a nonstandard Content-Type.
  // Validate the actual ISO-BMFF ftyp signature below instead of trusting this header.
  const bytes = await readBoundedBody(download, maxBytes, onProgress);
  if (!bytes.length) throw new Error("video_output_empty");
  if (bytes.length < 12 || String.fromCharCode(...bytes.slice(4, 8)) !== "ftyp") {
    const prefixHex = Array.from(bytes.slice(0, 32))
      .map((value) => value.toString(16).padStart(2, "0")).join("");
    const prefixText = new TextDecoder().decode(bytes.slice(0, 32))
      .replace(/[^\x20-\x7e]/g, ".").slice(0, 32);
    console.warn("Alpha output did not contain MP4 ftyp signature", {
      contentType: contentType || "missing",
      declaredLength: declaredLength || null,
      receivedBytes: bytes.length,
      prefixHex,
      prefixText,
    });
    throw new Error("video_mp4_signature_invalid");
  }
  const outputBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(outputBuffer).set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", outputBuffer);
  const sha256 = Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0")).join("");

  if (typeof onStage === "function") await onStage("saving");
  const bucketStorage = storage.from(bucket);
  const { error: removeError } = await bucketStorage.remove([storagePath]);
  if (removeError) throw new Error("video_storage_remove_" + removeError.message);
  const { error: uploadError } = await bucketStorage.upload(
    storagePath,
    new Blob([outputBuffer], { type: "video/mp4" }),
    { contentType: "video/mp4", upsert: false },
  );
  if (uploadError) throw new Error("video_storage_upload_" + uploadError.message);
  return { bytes: bytes.length, sha256 };
}
