// Read-only realtime data proxy for the Lab Ponsel dashboard.
// Browser -> https://labponsel.vercel.app/api/data -> this function ->
// https://labponsel-sandbox.duckdns.org/api/dashboard-data (bridge key
// stays server-side in LAB_SANDBOX_BRIDGE_KEY). GET only; no writes.
import https from 'node:https';

const HOST = 'labponsel-sandbox.duckdns.org';
const ORIGIN = 'https://labponsel.vercel.app';

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'CDN-Cache-Control': 'no-store',
      'Vercel-CDN-Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function handleData(request) {
  const url = new URL(request.url);
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' });
  if (url.pathname !== '/api/data' || url.search) return json(404, { error: 'data_route_not_found' });
  const host = request.headers.get('host');
  if (host && host !== 'labponsel.vercel.app') return json(403, { error: 'host_denied' });
  const origin = request.headers.get('origin');
  if (origin && origin !== ORIGIN) return json(403, { error: 'origin_denied' });
  const secFetch = request.headers.get('sec-fetch-site');
  if (secFetch && secFetch !== 'same-origin' && secFetch !== 'none') {
    return json(403, { error: 'origin_denied' });
  }
  const key = process.env.LAB_SANDBOX_BRIDGE_KEY || '';
  if (!/^[a-f0-9]{64}$/.test(key)) return json(503, { error: 'data_not_configured' });

  const upstream = await new Promise((resolve) => {
    const req = https.request(
      {
        host: HOST,
        port: 443,
        path: '/api/dashboard-data',
        method: 'GET',
        headers: { Host: HOST, 'X-Lab-Sandbox-Bridge': key },
        timeout: 12000,
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > 1024 * 1024) req.destroy(new Error('too_large'));
          else chunks.push(chunk);
        });
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve(null));
    req.end();
  });

  if (!upstream || upstream.status !== 200) return json(502, { error: 'data_upstream_unavailable' });
  let data;
  try {
    data = JSON.parse(upstream.body);
  } catch {
    return json(502, { error: 'data_upstream_unavailable' });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return json(502, { error: 'data_upstream_unavailable' });
  }
  return json(200, data);
}
