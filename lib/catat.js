// Pencatatan lewat dashboard dengan kata sandi tulis (keputusan Harry 2026-12-25).
// Kata sandi diperiksa di server setiap tulisan (env LAB_MONEY_PASSWORD,
// kata sandi uang yang Harry kenal; nilainya tidak pernah dikirim ke browser).
// Perintah terverifikasi masuk antrean Blob privat; akun utama Muse mengambil
// antrean, menulis final ke database akun utama, lalu menerbitkan snapshot.
// Tanpa kata sandi benar: ditolak. Ref unik sekali pakai (blob tanpa overwrite).
import { createHash, timingSafeEqual } from 'node:crypto';
import snapshot from '../data/dashboard-data.js';

const ORIGIN = 'https://labponsel.vercel.app';
const BLOB_API = 'https://blob.vercel-storage.com';
const TYPES = ['servis_masuk', 'pemasukan', 'pengeluaran', 'modal', 'penarikan', 'pribadi', 'rumah', 'ubah_status'];
const AKUN = ['Kas Tunai', 'Dompet Digital', 'Bank'];
const STATUS = ['baru_masuk', 'proses', 'selesai', 'diserahkan', 'dibatalkan'];

// Batas percobaan kata sandi per IP (memori instance; cukup untuk skala Lab Ponsel).
const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec) return false;
  if (now - rec.first > 10 * 60 * 1000) { attempts.delete(ip); return false; }
  return rec.count >= 5;
}
function recordFail(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now - rec.first > 10 * 60 * 1000) attempts.set(ip, { first: now, count: 1 });
  else rec.count += 1;
}

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

function originOk(request) {
  const host = request.headers.get('host');
  if (host && host !== 'labponsel.vercel.app') return false;
  const origin = request.headers.get('origin');
  if (origin && origin !== ORIGIN) return false;
  return true;
}

async function blobPut(pathname, body, token) {
  return fetch(`${BLOB_API}/?pathname=${encodeURIComponent(pathname)}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-api-version': '10',
      'x-vercel-blob-access': 'private',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '0',
      'x-content-type': 'application/json',
    },
    body,
  });
}

async function blobList(token) {
  const r = await fetch(`${BLOB_API}/?prefix=${encodeURIComponent('antrean/')}&limit=100`, {
    headers: { Authorization: `Bearer ${token}`, 'x-api-version': '10' },
  });
  if (!r.ok) throw new Error('blob_list_failed');
  const d = await r.json();
  return d.blobs || [];
}

function validate(type, data) {
  if (!TYPES.includes(type)) return 'jenis_tidak_dikenal';
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'data_tidak_valid';
  const str = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  const amt = (v) => Number.isInteger(v) && v > 0 && v <= 100000000;
  if (type === 'servis_masuk') {
    if (!str(data.pelanggan, 80) || !str(data.perangkat, 80) || !str(data.keluhan, 120)) return 'servis_tidak_lengkap';
    if (data.estimasi != null && !amt(data.estimasi)) return 'estimasi_tidak_valid';
  } else if (type === 'ubah_status') {
    if (!Number.isInteger(data.job_id) || data.job_id <= 0) return 'job_tidak_valid';
    if (!STATUS.includes(data.status_baru)) return 'status_tidak_valid';
  } else {
    if (!amt(data.jumlah)) return 'jumlah_tidak_valid';
    if (['pemasukan', 'pengeluaran', 'modal', 'penarikan'].includes(type) && !AKUN.includes(data.akun)) return 'akun_tidak_valid';
    if (!str(data.kategori, 60)) return 'kategori_tidak_valid';
    if (data.job_id != null && (!Number.isInteger(data.job_id) || data.job_id <= 0)) return 'job_tidak_valid';
    if (data.tagihan != null && !amt(data.tagihan)) return 'tagihan_tidak_valid';
  }
  return null;
}

function auditValues(type, data) {
  const total = snapshot.accounts
    .filter((a) => AKUN.includes(a.name))
    .reduce((s, a) => s + a.balance_idr, 0);
  const job = data.job_id ? snapshot.jobs.find((j) => j.id === data.job_id) : null;
  const before = { saldo_total: total, status_job: job ? job.status : null, dibayar_job: job ? job.paid_idr : null };
  const after = { ...before };
  if (type === 'pemasukan' || type === 'modal') after.saldo_total = total + data.jumlah;
  if (type === 'pengeluaran' || type === 'penarikan') after.saldo_total = total - data.jumlah;
  if (type === 'ubah_status') after.status_job = data.status_baru;
  if (type === 'pemasukan' && job) after.dibayar_job = (job.paid_idr || 0) + data.jumlah;
  let sisa = null;
  if (data.tagihan != null) sisa = data.tagihan - (after.dibayar_job || 0);
  return { sebelum: before, sesudah: after, sisa_tagihan: sisa, lunas: sisa !== null && sisa <= 0 };
}

export async function handleCatat(request, env = process.env) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/catat') return json(404, { error: 'route_not_found' });
  if (!env.LAB_MONEY_PASSWORD || !env.BLOB_READ_WRITE_TOKEN || !env.LAB_QUEUE_TOKEN) {
    return json(503, { error: 'catat_belum_dikonfigurasi' });
  }

  // Ambil antrean: hanya akun utama dengan token antrean server.
  if (request.method === 'GET' || request.method === 'DELETE') {
    const auth = request.headers.get('authorization') || '';
    if (!safeEqual(auth, `Bearer ${env.LAB_QUEUE_TOKEN}`)) return json(401, { error: 'token_antrean_salah' });
    try {
      if (request.method === 'GET') {
        const blobs = await blobList(env.BLOB_READ_WRITE_TOKEN);
        const items = [];
        for (const b of blobs) {
          const r = await fetch(b.url, { headers: { Authorization: `Bearer ${env.BLOB_READ_WRITE_TOKEN}` } });
          if (r.ok) items.push(await r.json());
        }
        items.sort((a, b) => String(a.waktu).localeCompare(String(b.waktu)));
        return json(200, { antrean: items });
      }
      const body = await request.json().catch(() => null);
      if (!body || !/^[A-Za-z0-9-]{8,80}$/.test(body.ref || '')) return json(400, { error: 'ref_tidak_valid' });
      const blobs = await blobList(env.BLOB_READ_WRITE_TOKEN);
      const target = blobs.find((b) => b.pathname === `antrean/${body.ref}.json`);
      if (!target) return json(404, { error: 'ref_tidak_ditemukan' });
      const r = await fetch(`${BLOB_API}/delete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.BLOB_READ_WRITE_TOKEN}`, 'x-api-version': '10', 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: [target.url] }),
      });
      if (!r.ok) return json(502, { error: 'hapus_antrean_gagal' });
      return json(200, { ok: true, dihapus: body.ref });
    } catch {
      return json(502, { error: 'antrean_tidak_terjangkau' });
    }
  }

  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (!originOk(request)) return json(403, { error: 'origin_denied' });
  const ip = (request.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
  if (rateLimited(ip)) return json(429, { error: 'terlalu_banyak_percobaan' });

  let body;
  try { body = await request.json(); } catch { return json(400, { error: 'json_tidak_valid' }); }
  if (!body || typeof body !== 'object') return json(400, { error: 'json_tidak_valid' });

  // Kata sandi diperiksa server setiap tulisan.
  if (!body.password || !safeEqual(body.password, env.LAB_MONEY_PASSWORD)) {
    recordFail(ip);
    return json(401, { error: 'kata_sandi_salah' });
  }
  if (!/^[A-Za-z0-9-]{8,80}$/.test(body.ref || '')) return json(400, { error: 'ref_tidak_valid' });
  const err = validate(body.type, body.data);
  if (err) return json(422, { error: err });

  const record = {
    ref: body.ref,
    type: body.type,
    data: body.data,
    waktu: new Date().toISOString(),
    saluran: 'dashboard',
    audit: auditValues(body.type, body.data),
    status: 'menunggu_akun_utama',
  };
  const put = await blobPut(`antrean/${body.ref}.json`, JSON.stringify(record), env.BLOB_READ_WRITE_TOKEN);
  if (put.status === 400 || put.status === 409) return json(409, { error: 'ref_sudah_dipakai' });
  if (!put.ok) return json(502, { error: 'antrean_gagal_disimpan' });
  return json(201, { ok: true, ref: body.ref, status: record.status, audit: record.audit });
}
