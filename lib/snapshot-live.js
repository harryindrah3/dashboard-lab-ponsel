// Snapshot live dashboard Lab Ponsel (Harry, 2026-12-25: harus live seperti Hermes).
// Akun utama Muse menerbitkan snapshot terbaru ke Blob privat lewat /api/terbit
// (token antrean server), /api/data membaca snapshot Blob paling baru dan hanya
// jatuh ke snapshot bawaan repo bila Blob kosong/tidak terjangkau. Dengan ini
// pencatatan tampil di dashboard dalam hitungan detik, tanpa push GitHub/deploy.
import { createHash, timingSafeEqual } from 'node:crypto';

const BLOB_API = 'https://blob.vercel-storage.com';
const PREFIX = 'snapshot/';

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

async function blobList(token) {
  const r = await fetch(`${BLOB_API}/?prefix=${encodeURIComponent(PREFIX)}&limit=100`, {
    headers: { Authorization: `Bearer ${token}`, 'x-api-version': '10' },
  });
  if (!r.ok) throw new Error('blob_list_failed');
  const d = await r.json();
  return d.blobs || [];
}

// Snapshot Blob paling baru (pathname snapshot/<generated_at>.json), atau null.
export async function latestSnapshot(env = process.env) {
  if (!env.BLOB_READ_WRITE_TOKEN) return null;
  const blobs = await blobList(env.BLOB_READ_WRITE_TOKEN);
  if (!blobs.length) return null;
  blobs.sort((a, b) => String(a.pathname).localeCompare(String(b.pathname)));
  const newest = blobs[blobs.length - 1];
  const r = await fetch(newest.url, { headers: { Authorization: `Bearer ${env.BLOB_READ_WRITE_TOKEN}` } });
  if (!r.ok) return null;
  const data = await r.json();
  return data && data.generated_at && Array.isArray(data.jobs) ? data : null;
}

export async function handleTerbit(request, env = process.env) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/terbit') return json(404, { error: 'route_not_found' });
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (!env.BLOB_READ_WRITE_TOKEN || !env.LAB_QUEUE_TOKEN) return json(503, { error: 'terbit_belum_dikonfigurasi' });
  const auth = request.headers.get('authorization') || '';
  if (!safeEqual(auth, `Bearer ${env.LAB_QUEUE_TOKEN}`)) return json(401, { error: 'token_salah' });
  let body;
  try { body = await request.json(); } catch { return json(400, { error: 'json_tidak_valid' }); }
  if (!body || typeof body !== 'object' || !body.generated_at || !Array.isArray(body.accounts)
      || !Array.isArray(body.jobs) || !Array.isArray(body.transactions) || !Array.isArray(body.stock)) {
    return json(422, { error: 'snapshot_tidak_valid' });
  }
  const stamp = String(body.generated_at).replace(/[^0-9A-Za-z.-]/g, '');
  const pathname = `${PREFIX}${stamp}.json`;
  const put = await fetch(`${BLOB_API}/?pathname=${encodeURIComponent(pathname)}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${env.BLOB_READ_WRITE_TOKEN}`,
      'x-api-version': '10',
      'x-vercel-blob-access': 'private',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
      'x-content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!put.ok) return json(502, { error: 'snapshot_gagal_disimpan' });
  return json(201, { ok: true, generated_at: body.generated_at });
}
