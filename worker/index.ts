/**
 * Cloudflare Worker for Tabiorama (타비오라마 · タビオラマ)
 * Designed strictly for Cloudflare Workers Free Plan sustainability:
 * - Static assets, SEO/GEO files, and /s/:id SPA HTML are served directly by Workers Static Assets
 *   (unlimited & free, 0 Worker invocations) with custom headers in `public/_headers`.
 * - Only `/api/*` invokes this Worker:
 *   - POST /api/share & GET /api/share/:id -> Edge-cached KV short URLs with strict validation & quota fallback
 *   - GET /api/weather?lat=...&lon=... -> Commercial-compliant MET Norway proxy with 45m edge cache
 */

export interface ShareMetadata {
  title?: string;
  days?: number;
  items?: number;
  route?: string;
}

export interface Env {
  ASSETS: {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  };
  SHARE_KV: {
    get(key: string): Promise<string | null>;
    getWithMetadata<M = ShareMetadata>(
      key: string,
      type?: 'text',
    ): Promise<{ value: string | null; metadata: M | null }>;
    put(
      key: string,
      value: string,
      options?: { expirationTtl?: number; metadata?: ShareMetadata },
    ): Promise<void>;
  };
}

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

const SHARE_TTL_SECONDS = 60 * 60 * 24 * 365; // 1 year
const MAX_BODY_BYTES = 140 * 1024; // 140 KB request body guard
const MAX_PAYLOAD_CHARS = 128 * 1024; // 128 KB compressed LZString guard
const SHORT_ID_PATTERN = /^[a-z0-9]{6,12}$/i;
/** LZString.compressToEncodedURIComponent alphabet (+, -, $, _, A-Z, a-z, 0-9). */
const LZ_URI_PATTERN = /^[A-Za-z0-9+$\-_]+$/;
const SHORT_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'; // unambiguous 31-char alphabet
const WEATHER_USER_AGENT = 'tabiorama/1.0 (+https://go.tabiorama.workers.dev)';

function getEdgeCache(): Cache | undefined {
  return (caches as unknown as { default?: Cache }).default;
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

/** Deterministic 8-char short ID from SHA-256 of payload (avoids duplicate KV writes!). */
async function hashShortId(payload: string): Promise<string> {
  const bytes = new TextEncoder().encode(payload);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let id = '';
  for (let i = 0; i < 8; i += 1) {
    id += SHORT_ALPHABET[digest[i] % SHORT_ALPHABET.length];
  }
  return id;
}

async function handleCreateShare(
  request: Request,
  env: Env,
  ctx: WorkerExecutionContext,
  origin: string,
): Promise<Response> {
  // Reject cross-site browser requests so third-party pages cannot burn our Free Plan KV write quota.
  const reqOrigin = request.headers.get('origin');
  if (reqOrigin && reqOrigin !== origin) {
    return jsonResponse({ error: 'forbidden_origin' }, 403, { 'Cache-Control': 'no-store' });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'payload_too_large' }, 413);
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return jsonResponse({ error: 'invalid_body' }, 400);
  }
  if (rawText.length === 0 || rawText.length > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'invalid_payload_size' }, 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'invalid_json' }, 400);
  }

  const payload =
    typeof parsed === 'object' && parsed !== null && 'payload' in parsed
      ? (parsed as { payload: unknown }).payload
      : null;

  const rawMeta =
    typeof parsed === 'object' && parsed !== null && 'meta' in parsed
      ? (parsed as { meta: unknown }).meta
      : null;

  let metadata: ShareMetadata | undefined;
  if (typeof rawMeta === 'object' && rawMeta !== null) {
    const m = rawMeta as Record<string, unknown>;
    const cleanTitle =
      typeof m.title === 'string' ? m.title.replace(/[\r\n<>]+/g, ' ').trim().slice(0, 80) : undefined;
    const cleanRoute =
      typeof m.route === 'string' ? m.route.replace(/[\r\n<>]+/g, ' ').trim().slice(0, 120) : undefined;
    const days =
      typeof m.days === 'number' && Number.isInteger(m.days) && m.days >= 1 && m.days <= 30
        ? m.days
        : undefined;
    const items =
      typeof m.items === 'number' && Number.isInteger(m.items) && m.items >= 0 && m.items <= 500
        ? m.items
        : undefined;
    if (cleanTitle || cleanRoute || days !== undefined || items !== undefined) {
      metadata = { title: cleanTitle, days, items, route: cleanRoute };
    }
  }

  if (
    typeof payload !== 'string' ||
    payload.length < 8 ||
    payload.length > MAX_PAYLOAD_CHARS ||
    !LZ_URI_PATTERN.test(payload)
  ) {
    return jsonResponse({ error: 'invalid_payload' }, 400);
  }

  const id = await hashShortId(payload);
  const cache = getEdgeCache();
  const getCacheKey = new Request(`${origin}/api/share/${id}`, { method: 'GET' });

  // 1. Fast path: check edge cache first (0 KV reads & 0 KV writes if already cached!).
  let reused = false;
  if (cache) {
    const cached = await cache.match(getCacheKey);
    if (cached) {
      try {
        const cachedData = (await cached.json()) as { payload?: string };
        if (cachedData?.payload === payload) reused = true;
      } catch {
        // Ignore malformed cache entry.
      }
    }
  }

  // 2. Otherwise check KV and write only when new (protects 1,000/day Free Plan KV write limit).
  if (!reused) {
    try {
      const existing = await env.SHARE_KV.get(id);
      if (existing === payload) {
        reused = true;
      } else {
        await env.SHARE_KV.put(id, payload, { expirationTtl: SHARE_TTL_SECONDS, metadata });
      }
    } catch (error) {
      // On Cloudflare Free Plan, exceeding daily KV limits returns an error (never bills overage).
      // Return 429 so the client gracefully falls back to a self-contained #share=... URL.
      console.warn(
        JSON.stringify({
          event: 'share_kv_limit_or_error',
          id,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      return jsonResponse({ error: 'quota_exceeded' }, 429, { 'Cache-Control': 'no-store' });
    }
  }

  // 3. Warm the GET edge cache asynchronously so immediate link opens cost 0 KV reads.
  if (cache) {
    const warmResponse = jsonResponse(
      { id, payload, meta: metadata },
      200,
      { 'Cache-Control': 'public, max-age=3600, s-maxage=86400' },
    );
    ctx.waitUntil(cache.put(getCacheKey, warmResponse));
  }

  console.log(JSON.stringify({ event: 'share_created', id, bytes: payload.length, reused }));

  return jsonResponse(
    {
      id,
      url: `${origin}/s/${id}`,
      expiresInDays: 365,
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
}

async function handleGetShare(
  id: string,
  env: Env,
  ctx: WorkerExecutionContext,
  origin: string,
): Promise<Response> {
  if (!SHORT_ID_PATTERN.test(id)) {
    return jsonResponse({ error: 'invalid_id' }, 400);
  }

  const cache = getEdgeCache();
  const cacheKey = new Request(`${origin}/api/share/${id}`, { method: 'GET' });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  let payload: string | null;
  try {
    payload = await env.SHARE_KV.get(id);
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'share_kv_read_error',
        id,
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    return jsonResponse({ error: 'storage_unavailable' }, 503, { 'Cache-Control': 'no-store' });
  }

  if (!payload) {
    return jsonResponse({ error: 'not_found' }, 404, { 'Cache-Control': 'no-store' });
  }

  const response = jsonResponse(
    { id, payload },
    200,
    { 'Cache-Control': 'public, max-age=3600, s-maxage=86400' },
  );

  if (cache) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }
  return response;
}

async function handleWeatherProxy(
  request: Request,
  url: URL,
  ctx: WorkerExecutionContext,
): Promise<Response> {
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  // Restrict proxy strictly to Korea & Japan bounding box (prevents open-proxy abuse).
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < 20 ||
    lat > 48 ||
    lon < 120 ||
    lon > 150
  ) {
    return jsonResponse({ error: 'invalid_coordinates' }, 400);
  }

  // Snap to 0.1° grid (~10 km) to maximize Cloudflare edge cache hit rate across all visitors.
  const latGrid = lat.toFixed(1);
  const lonGrid = lon.toFixed(1);
  const upstreamUrl = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${latGrid}&lon=${lonGrid}`;

  const cache = getEdgeCache();
  const cacheKey = new Request(
    `${url.origin}/api/weather?lat=${latGrid}&lon=${lonGrid}`,
    { method: 'GET' },
  );

  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const upstream = await fetch(upstreamUrl, {
    headers: {
      'User-Agent': WEATHER_USER_AGENT,
      Accept: 'application/json',
    },
  });

  if (!upstream.ok) {
    console.error(
      JSON.stringify({
        event: 'weather_upstream_error',
        status: upstream.status,
        lat: latGrid,
        lon: lonGrid,
      }),
    );
    return jsonResponse({ error: 'upstream_error', status: upstream.status }, 502);
  }

  const body = await upstream.text();
  const response = new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=1800, s-maxage=2700, stale-while-revalidate=1800',
      'X-Weather-Attribution': 'MET Norway (CC BY 4.0)',
      'X-Content-Type-Options': 'nosniff',
    },
  });

  if (cache && request.method === 'GET') {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }
  return response;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function replaceMetaContent(html: string, attrName: 'name' | 'property', attrValue: string, content: string): string {
  const escaped = escapeHtmlAttr(content);
  const pattern = new RegExp(
    `(<meta\\b[^>]*\\b${attrName}="${attrValue}"[^>]*\\bcontent=")[^"]*(")`,
    'i',
  );
  return html.replace(pattern, `$1${escaped}$2`);
}

async function handleSharedPageOg(
  id: string,
  request: Request,
  env: Env,
  ctx: WorkerExecutionContext,
  url: URL,
): Promise<Response> {
  if (!SHORT_ID_PATTERN.test(id)) {
    return env.ASSETS.fetch(request);
  }

  const cache = getEdgeCache();
  const cacheKey = new Request(`${url.origin}/s/${id}`, { method: 'GET' });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  let metadata: ShareMetadata | null = null;
  if (cache) {
    const apiCached = await cache.match(new Request(`${url.origin}/api/share/${id}`, { method: 'GET' }));
    if (apiCached) {
      try {
        const parsed = (await apiCached.json()) as { meta?: ShareMetadata };
        if (parsed?.meta) metadata = parsed.meta;
      } catch {
        // Ignore malformed cache entry.
      }
    }
  }
  if (!metadata) {
    try {
      const res = await env.SHARE_KV.getWithMetadata<ShareMetadata>(id, 'text');
      metadata = res.metadata;
    } catch {
      // Fall back to default SPA HTML if KV is temporarily unavailable.
    }
  }

  // Fetch "/" (never "/index.html", which Workers Static Assets 307-redirects to "/").
  const assetResponse = await env.ASSETS.fetch(new Request(`${url.origin}/`, { method: 'GET' }));
  if (!metadata?.title) {
    return assetResponse;
  }

  const statsBits: string[] = [];
  if (metadata.days) statsBits.push(`${metadata.days}D`);
  if (metadata.items !== undefined) statsBits.push(`${metadata.items} stops`);
  const pageTitle = `${metadata.title}${statsBits.length ? ` (${statsBits.join(' · ')})` : ''} — Tabiorama`;
  const pageDesc = metadata.route
    ? `${metadata.route} · Interactive 3D Korea & Japan travel itinerary on Tabiorama`
    : `${metadata.title} · Interactive 3D Korea & Japan travel diorama & street map on Tabiorama`;
  const shareUrl = `${url.origin}/s/${id}`;

  let html = await assetResponse.text();
  html = html.replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtmlAttr(pageTitle)}</title>`);
  html = replaceMetaContent(html, 'property', 'og:title', pageTitle);
  html = replaceMetaContent(html, 'property', 'og:description', pageDesc);
  html = replaceMetaContent(html, 'property', 'og:url', shareUrl);
  html = replaceMetaContent(html, 'name', 'twitter:title', pageTitle);
  html = replaceMetaContent(html, 'name', 'twitter:description', pageDesc);
  html = replaceMetaContent(html, 'name', 'description', pageDesc);

  const finalResponse = new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });

  if (cache && request.method === 'GET') {
    ctx.waitUntil(cache.put(cacheKey, finalResponse.clone()));
  }
  return finalResponse;
}

export default {
  async fetch(request: Request, env: Env, ctx: WorkerExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // 1. Short Share API
    if (pathname === '/api/share' && request.method === 'POST') {
      return handleCreateShare(request, env, ctx, url.origin);
    }
    if (pathname.startsWith('/api/share/') && request.method === 'GET') {
      const id = pathname.slice('/api/share/'.length).replace(/\/$/, '');
      return handleGetShare(id, env, ctx, url.origin);
    }

    // 2. Dynamic OG preview tags for /s/:id links (KakaoTalk / LINE / Slack / X / iMessage)
    if (pathname.startsWith('/s/') && request.method === 'GET') {
      const id = pathname.slice('/s/'.length).replace(/\/$/, '');
      return handleSharedPageOg(id, request, env, ctx, url);
    }

    // 3. Commercial-compliant MET Norway Weather Proxy
    if (pathname === '/api/weather' && request.method === 'GET') {
      return handleWeatherProxy(request, url, ctx);
    }

    // 4. Unknown /api/* routes return JSON 404 (never fall through to HTML).
    if (pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'not_found' }, 404, { 'Cache-Control': 'no-store' });
    }

    // 5. Static Assets fallback (normally handled before Worker invocation for free).
    return env.ASSETS.fetch(request);
  },
};
