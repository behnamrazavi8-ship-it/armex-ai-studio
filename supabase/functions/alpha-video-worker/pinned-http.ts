const MAX_HEADER_BYTES = 32 * 1024;
const MAX_BODY_BYTES = 50 * 1024 * 1024;

const safeClose = (resource: { close: () => void }) => {
  try { resource.close(); } catch { /* The response stream may already have closed the socket. */ }
};

import { isPublicIpv4 } from "./ip-safety.mjs";

async function withTimeout<T>(
  promise: Promise<T>,
  milliseconds: number,
  errorCode: string,
  onLate?: (value: T) => void,
): Promise<T> {
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guarded = promise.then((value) => {
    if (expired) onLate?.(value);
    return value;
  });
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new Error(errorCode));
    }, milliseconds);
  });
  try {
    return await Promise.race([guarded, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function findHeaderEnd(bytes: Uint8Array): number {
  for (let i = 0; i <= bytes.length - 4; i++) {
    if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) return i + 4;
  }
  return -1;
}

import { parsePinnedHttpHeaders } from "./http-headers.mjs";

export function decodeChunkedBody(raw: Uint8Array): Uint8Array {
  let offset = 0;
  let total = 0;
  const chunks: Uint8Array[] = [];
  const readLine = (): string => {
    const start = offset;
    while (offset + 1 < raw.length && !(raw[offset] === 13 && raw[offset + 1] === 10)) offset++;
    if (offset + 1 >= raw.length) throw new Error("pinned_http_chunked_body_incomplete");
    const line = new TextDecoder("ascii").decode(raw.subarray(start, offset));
    offset += 2;
    return line;
  };

  while (true) {
    const line = readLine();
    if (!/^[0-9a-fA-F]+(?:;[\x20-\x7e]*)?$/.test(line)) {
      throw new Error("pinned_http_invalid_chunk_size");
    }
    const size = Number.parseInt(line.split(";")[0], 16);
    if (!Number.isSafeInteger(size) || size < 0 || total + size > MAX_BODY_BYTES) {
      throw new Error("video_output_too_large");
    }
    if (size === 0) {
      let trailerBytes = 0;
      while (true) {
        const trailer = readLine();
        trailerBytes += trailer.length + 2;
        if (trailerBytes > 16 * 1024) throw new Error("pinned_http_chunked_trailers_too_large");
        if (trailer === "") break;
        const colon = trailer.indexOf(":");
        if (colon <= 0 || /^[ \t]/.test(trailer)) throw new Error("pinned_http_invalid_trailer");
        const name = trailer.slice(0, colon).toLowerCase();
        if (["content-length", "transfer-encoding", "host", "content-encoding"].includes(name)) {
          throw new Error("pinned_http_forbidden_trailer");
        }
      }
      if (offset !== raw.length) throw new Error("pinned_http_chunked_trailing_bytes");
      const output = new Uint8Array(total);
      let cursor = 0;
      for (const chunk of chunks) { output.set(chunk, cursor); cursor += chunk.byteLength; }
      return output;
    }
    if (offset + size + 2 > raw.length) throw new Error("pinned_http_chunked_body_incomplete");
    const chunk = raw.slice(offset, offset + size);
    offset += size;
    if (raw[offset] !== 13 || raw[offset + 1] !== 10) {
      throw new Error("pinned_http_invalid_chunk_terminator");
    }
    offset += 2;
    chunks.push(chunk);
    total += size;
  }
}

async function resolvePinnedIpv4(host: string): Promise<string[]> {
  let a: string[];
  try {
    a = await withTimeout(
      Deno.resolveDns(host, "A"),
      8000,
      "provider_output_dns_timeout",
    );
  } catch {
    throw new Error("provider_output_dns_resolution_failed");
  }
  // The transport only ever opens TCP to validated IPv4 literals. It does not
  // resolve or connect to AAAA records, so dual-stack hosts remain safe without
  // relying on resolver-specific behavior for an absent AAAA record.
  if (!a.length || a.some((ip) => !isPublicIpv4(ip))) {
    throw new Error("provider_output_dns_not_public_ipv4");
  }
  return [...new Set(a)];
}

async function connectPinned(ip: string, host: string): Promise<Deno.TlsConn> {
  const pendingTcp = Deno.connect({ hostname: ip, port: 443, transport: "tcp" }).catch(() => {
    throw new Error("provider_output_connect_failed");
  });
  const tcp = await withTimeout(
    pendingTcp,
    10000,
    "provider_output_connect_timeout",
    (lateSocket) => safeClose(lateSocket),
  );
  try {
    const peer = tcp.remoteAddr;
    if (peer.transport !== "tcp" || peer.hostname !== ip) {
      throw new Error("provider_output_peer_ip_mismatch");
    }
    // TCP is opened to the already-validated literal IP. TLS still uses the
    // original hostname for SNI and certificate hostname verification.
    const pendingTls = Deno.startTls(tcp, { hostname: host, alpnProtocols: ["http/1.1"] }).catch(() => {
      // Certificate/SNI failures are terminal; do not disguise them as transient network errors.
      throw new Error("provider_output_tls_handshake_failed");
    });
    return await withTimeout(
      pendingTls,
      10000,
      "provider_output_tls_timeout",
      (lateTls) => safeClose(lateTls),
    );
  } catch (error) {
    safeClose(tcp);
    throw error;
  }
}

export async function fetchPinnedHttps(rawUrl: string, authorization?: string): Promise<Response> {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" || url.port && url.port !== "443" || url.username || url.password) {
    throw new Error("provider_output_url_rejected");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const ips = await resolvePinnedIpv4(host);
  let lastError: unknown;
  for (const ip of ips) {
    let tls: Deno.TlsConn | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      tls = await connectPinned(ip, host);
      const socket = tls;
      const abortSocket = () => { safeClose(socket); };
      timer = setTimeout(abortSocket, 30000);
      const writer = socket.writable.getWriter();
      const alphaHost = host === "appalpha.ir" || host.endsWith(".appalpha.ir");
      const authLine = alphaHost && authorization && !/[\\r\\n]/.test(authorization)
        ? [`Authorization: ${authorization}`]
        : [];
      const request = [
        `GET ${url.pathname || "/"}${url.search} HTTP/1.1`,
        `Host: ${host}`,
        ...authLine,
        "Accept: video/mp4, application/octet-stream;q=0.9, */*;q=0.1",
        "Accept-Encoding: identity",
        "Connection: close",
        "User-Agent: LOKAL-AI-Video-Worker/1.0",
        "",
        "",
      ].join("\r\n");
      try {
        await writer.write(new TextEncoder().encode(request));
      } catch {
        throw new Error("provider_output_transport_write_failed");
      } finally {
        writer.releaseLock();
      }

      const reader = socket.readable.getReader();
      const headerParts: Uint8Array[] = [];
      let headerBytes = 0;
      let headerEnd = -1;
      let initialBody = new Uint8Array();
      while (headerEnd < 0) {
        let headerRead;
        try {
          headerRead = await reader.read();
        } catch {
          throw new Error("provider_output_transport_read_failed");
        }
        const { done, value } = headerRead;
        if (done || !value) throw new Error("pinned_http_headers_incomplete");
        headerParts.push(value);
        headerBytes += value.byteLength;
        if (headerBytes > MAX_HEADER_BYTES) throw new Error("pinned_http_headers_too_large");
        const combined = new Uint8Array(headerBytes);
        let offset = 0;
        for (const part of headerParts) { combined.set(part, offset); offset += part.byteLength; }
        headerEnd = findHeaderEnd(combined);
        if (headerEnd >= 0) {
          const decoder = new TextDecoder("latin1");
          const parsed = parsePinnedHttpHeaders(decoder.decode(combined.subarray(0, headerEnd - 4)));
          initialBody = combined.slice(headerEnd);
          const contentLength = parsed.contentLength;
          if (contentLength !== null && contentLength > MAX_BODY_BYTES) {
            throw new Error("video_output_too_large");
          }
          if (parsed.chunked) {
            const rawParts: Uint8Array[] = [];
            let rawBytes = initialBody.byteLength;
            if (rawBytes > MAX_BODY_BYTES + 1024 * 1024) throw new Error("video_output_too_large");
            if (initialBody.byteLength) rawParts.push(initialBody);
            while (true) {
              let next;
              try { next = await reader.read(); } catch {
                throw new Error("provider_output_transport_read_failed");
              }
              if (next.done || !next.value) break;
              rawBytes += next.value.byteLength;
              if (rawBytes > MAX_BODY_BYTES + 1024 * 1024) throw new Error("video_output_too_large");
              rawParts.push(next.value);
            }
            const raw = new Uint8Array(rawBytes);
            let rawOffset = 0;
            for (const part of rawParts) { raw.set(part, rawOffset); rawOffset += part.byteLength; }
            const decoded = decodeChunkedBody(raw);
            const responseHeaders = new Headers(parsed.headers);
            responseHeaders.delete("transfer-encoding");
            responseHeaders.set("content-length", String(decoded.byteLength));
            reader.cancel().catch(() => {});
            safeClose(socket);
            clearTimeout(timer);
            timer = undefined;
            const decodedBody = new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(decoded);
                controller.close();
              },
            });
            return new Response(decodedBody, { status: parsed.status, headers: responseHeaders });
          }
          if ([301, 302, 303, 307, 308].includes(parsed.status) || [204, 205, 304].includes(parsed.status) || contentLength === 0) {
            reader.cancel().catch(() => {});
            safeClose(socket);
            clearTimeout(timer);
            timer = undefined;
            return new Response(null, { status: parsed.status, headers: parsed.headers });
          }
          if (initialBody.byteLength > MAX_BODY_BYTES || contentLength !== null && initialBody.byteLength > contentLength) {
            throw new Error("video_output_too_large");
          }
          let sentInitial = false;
          let sent = 0;
          const body = new ReadableStream<Uint8Array>({
            async pull(controller) {
              try {
                if (!sentInitial) {
                  sentInitial = true;
                  if (initialBody.byteLength) {
                    const first = contentLength === null ? initialBody : initialBody.subarray(0, contentLength);
                    sent += first.byteLength;
                    controller.enqueue(first);
                    if (contentLength !== null && sent === contentLength) {
                      controller.close();
                      reader.cancel().catch(() => {});
                      safeClose(socket);
                      if (timer !== undefined) clearTimeout(timer);
                      return;
                    }
                    return;
                  }
                }
                const next = await reader.read();
                if (next.done || !next.value) {
                  if (contentLength !== null && sent !== contentLength) throw new Error("pinned_http_body_length_mismatch");
                  controller.close();
                  safeClose(socket);
                  if (timer !== undefined) clearTimeout(timer);
                  return;
                }
                let chunk = next.value;
                if (contentLength !== null) {
                  const remaining = contentLength - sent;
                  if (chunk.byteLength > remaining) {
                    throw new Error("pinned_http_body_length_mismatch");
                  }
                }
                sent += chunk.byteLength;
                if (sent > MAX_BODY_BYTES) throw new Error("video_output_too_large");
                controller.enqueue(chunk);
                if (contentLength !== null && sent === contentLength) {
                  controller.close();
                  reader.cancel().catch(() => {});
                  safeClose(socket);
                  if (timer !== undefined) clearTimeout(timer);
                }
              } catch (error) {
                const message = error instanceof Error ? error.message : "";
                const safeError = message === "video_output_too_large" ||
                    message === "pinned_http_body_length_mismatch"
                  ? error
                  : new Error("provider_output_transport_stream_error");
                controller.error(safeError);
                safeClose(socket);
                if (timer !== undefined) clearTimeout(timer);
              }
            },
            async cancel() {
              await reader.cancel().catch(() => {});
              safeClose(socket);
              if (timer !== undefined) clearTimeout(timer);
            },
          });
          return new Response(body, { status: parsed.status, headers: parsed.headers });
        }
      }
      throw new Error("pinned_http_headers_incomplete");
    } catch (error) {
      lastError = error;
      if (tls) safeClose(tls);
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("provider_output_pinned_connect_failed");
}
