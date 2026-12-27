/**
 * Cloudflare Worker for Japan <-> Korea 3D Travel Diorama Planner
 * - Serves Vite static assets with SPA fallback & SEO/GEO headers
 * - POST /api/share & GET /api/share/:id -> KV-backed short URLs (/s/:id)
 * - GET /api/weather?lat=...&lon=... -> Commercial-compliant MET Norway proxy with edge caching
 */

export interface Env {
  ASSETS: {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  };
  SHARE_KV: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  };
}

const SHARE_TTL_SECONDS = 60 * 60 * 24 * 365; // 1 year
const MAX_PAYLOAD_BYTES = 256 * 1024; // 256 KB guard
const SHORT_ID_PATTERN = /^[a-z0-9]{6,12}$/i;
const SHORT_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'; // unambiguous 31-char alphabet
const WEATHER_USER_AGENT =
  'krjp-3d-travel/1.0 (+https://github.com/kukuri1999/krjp-3d-travel)';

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

async function handleCreateShare(request: Request, env: Env, origin: string): Promise<Response> {
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > MAX_PAYLOAD_BYTES) {
    return jsonResponse({ error: 'payload_too_large' }, 413);
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return jsonResponse({ error: 'invalid_body' }, 400);
  }
  if (rawText.length === 0 || rawText.length > MAX_PAYLOAD_BYTES) {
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

  if (typeof payload !== 'string' || payload.length < 8 || payload.length > 200_000) {
    return jsonResponse({ error: 'invalid_payload' }, 400);
  }

  const id = await hashShortId(payload);
  const existing = await env.SHARE_KV.get(id);
  if (existing !== payload) {
    await env.SHARE_KV.put(id, payload, { expirationTtl: SHARE_TTL_SECONDS });
  }

  console.log(JSON.stringify({ event: 'share_created', id, bytes: payload.length, reused: existing === payload }));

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

async function handleGetShare(id: string, env: Env): Promise<Response> {
  if (!SHORT_ID_PATTERN.test(id)) {
    return jsonResponse({ error: 'invalid_id' }, 400);
  }
  const payload = await env.SHARE_KV.get(id);
  if (!payload) {
    return jsonResponse({ error: 'not_found' }, 404, { 'Cache-Control': 'no-store' });
  }
  return jsonResponse(
    { id, payload },
    200,
    { 'Cache-Control': 'public, max-age=3600' },
  );
}

async function handleWeatherProxy(request: Request, url: URL): Promise<Response> {
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  // Restrict proxy strictly to Korea & Japan bounding box (prevents open-proxy abuse)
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

  const latFixed = lat.toFixed(2);
  const lonFixed = lon.toFixed(2);
  const upstreamUrl = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${latFixed}&lon=${lonFixed}`;

  const cache = (caches as unknown as { default?: Cache }).default;
  const cacheKey = new Request(
    `${url.origin}/api/weather?lat=${latFixed}&lon=${lonFixed}`,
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
    console.error(JSON.stringify({ event: 'weather_upstream_error', status: upstream.status, lat: latFixed, lon: lonFixed }));
    return jsonResponse({ error: 'upstream_error', status: upstream.status }, 502);
  }

  const body = await upstream.text();
  const response = new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=1800, s-maxage=1800',
      'X-Weather-Attribution': 'MET Norway (CC BY 4.0)',
      'X-Content-Type-Options': 'nosniff',
    },
  });

  if (cache && request.method === 'GET') {
    await cache.put(cacheKey, response.clone());
  }
  return response;
}

function applyStaticHeaders(pathname: string, assetResponse: Response): Response {
  const headers = new Headers(assetResponse.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (pathname.startsWith('/assets/')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (pathname === '/llms.txt' || pathname === '/llms-full.txt') {
    headers.set('Content-Type', 'text/markdown; charset=utf-8');
    headers.set('Cache-Control', 'public, max-age=3600');
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('X-Robots-Tag', 'index, follow');
  } else if (pathname === '/robots.txt') {
    headers.set('Content-Type', 'text/plain; charset=utf-8');
    headers.set('Cache-Control', 'public, max-age=3600');
  } else if (pathname === '/sitemap.xml') {
    headers.set('Content-Type', 'application/xml; charset=utf-8');
    headers.set('Cache-Control', 'public, max-age=3600');
  } else if (pathname === '/site.webmanifest') {
    headers.set('Content-Type', 'application/manifest+json; charset=utf-8');
    headers.set('Cache-Control', 'public, max-age=3600');
  }

  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // 1. Short Share API
    if (pathname === '/api/share' && request.method === 'POST') {
      return handleCreateShare(request, env, url.origin);
    }
    if (pathname.startsWith('/api/share/') && request.method === 'GET') {
      const id = pathname.slice('/api/share/'.length).replace(/\/$/, '');
      return handleGetShare(id, env);
    }

    // 2. Commercial-compliant MET Norway Weather Proxy
    if (pathname === '/api/weather' && request.method === 'GET') {
      return handleWeatherProxy(request, url);
    }

    // 3. Short Share Page (/s/:id) -> serve SPA index.html
    if (pathname.startsWith('/s/')) {
      const indexReq = new Request(`${url.origin}/index.html`, {
        method: request.method,
        headers: request.headers,
      });
      const res = await env.ASSETS.fetch(indexReq);
      return applyStaticHeaders('/index.html', res);
    }

    // 4. Static Assets + SPA fallback
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.status === 404 && !pathname.includes('.')) {
      const indexReq = new Request(`${url.origin}/index.html`, {
        method: request.method,
        headers: request.headers,
      });
      const fallback = await env.ASSETS.fetch(indexReq);
      return applyStaticHeaders('/index.html', fallback);
    }
    return applyStaticHeaders(pathname, assetRes);
  },
};
