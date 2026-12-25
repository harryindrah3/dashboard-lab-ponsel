// Dashboard data from the Muse main account (Direktur Umum) recording system.
// Cutover 2026-12-25: recording moved from Hermes to the main account.
// The main-account database lives on the Muse machine, so this route serves
// the published snapshot in data/dashboard-data.js. It is refreshed by
// regenerating that file after each final recording and pushing this repo.
// GET only; no writes. Same fields/limits as the previous upstream data.
import snapshot from '../data/dashboard-data.js';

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
  return json(200, snapshot);
}
