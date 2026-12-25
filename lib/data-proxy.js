// Dashboard data from the Muse main account (Direktur Umum) recording system.
// Cutover 2026-12-25: recording moved from Hermes to the main account.
// Live sejak 2026-12-25 malam: akun utama menerbitkan snapshot ke Blob privat
// lewat /api/terbit tiap pencatatan final; route ini membaca snapshot Blob
// paling baru. Snapshot bawaan repo hanya cadangan bila Blob kosong/gagal.
// GET only; no writes. Same fields/limits as the previous upstream data.
import snapshot from '../data/dashboard-data.js';
import { latestSnapshot } from './snapshot-live.js';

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

export async function handleData(request, env = process.env) {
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
  try {
    const live = await latestSnapshot(env);
    if (live && String(live.generated_at) > String(snapshot.generated_at)) return json(200, live);
  } catch { /* Blob tidak terjangkau: pakai snapshot bawaan */ }
  return json(200, snapshot);
}
