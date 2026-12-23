// Read-only realtime data proxy for the Lab Ponsel dashboard.
// Browser -> https://labponsel.vercel.app/api/data -> this function ->
// https://labponsel-sandbox.duckdns.org/api/dashboard-data (bridge key
// stays server-side in LAB_SANDBOX_BRIDGE_KEY). GET only; no writes.
import https from 'node:https';
import { timingSafeEqual } from 'node:crypto';

const HOST = 'labponsel-sandbox.duckdns.org';
const ORIGIN = 'https://labponsel.vercel.app';

// Potensi gaji bulan ini = 100% laba bersih kas bulan berjalan:
// pemasukan (income) dikurangi pengeluaran usaha (expense), termasuk
// proyek SKB/Kesbangpol. Modal masuk, penarikan, pindah antar akun, dan
// saldo awal tidak dihitung. Dihitung dari transaksi bulan berjalan yang
// diterima dashboard; pencatatan tetap di Hermes.
export function hitungPotensiGaji(data) {
  const bulan = String(data?.generated_at || '').slice(0, 7);
  const tx = Array.isArray(data?.transactions) ? data.transactions : [];
  let pemasukan = 0, pengeluaran = 0, jumlah = 0, palingAwal = null;
  for (const t of tx) {
    const tanggal = String(t?.transaction_date || '');
    if (!bulan || !tanggal.startsWith(bulan)) continue;
    const nominal = Number(t?.amount_idr);
    if (!Number.isFinite(nominal)) continue;
    if (t.kind === 'income') pemasukan += nominal;
    else if (t.kind === 'expense') pengeluaran += nominal;
    else continue;
    jumlah += 1;
    if (!palingAwal || tanggal < palingAwal) palingAwal = tanggal;
  }
  return {
    bulan,
    amount_idr: pemasukan - pengeluaran,
    pemasukan_idr: pemasukan,
    pengeluaran_idr: pengeluaran,
    jumlah_transaksi: jumlah,
    transaksi_paling_awal: palingAwal,
  };
}

function samarkanTeks(v) {
  return typeof v === 'string' ? v.replace(/−?Rp\s?-?[\d][\d.,]*/gi, 'Rp•••') : v;
}

// Tanpa password yang benar, angka uang tidak dikirim ke browser sama
// sekali: saldo, nominal transaksi, dan uang terbayar dinolkan, nominal
// Rp di teks bebas disamarkan, potensi gaji tidak disertakan.
export function samarkanDataUang(data) {
  const salin = JSON.parse(JSON.stringify(data));
  if (Array.isArray(salin.accounts)) for (const a of salin.accounts) a.balance_idr = 0;
  if (Array.isArray(salin.transactions)) for (const t of salin.transactions) {
    t.amount_idr = 0;
    t.description = samarkanTeks(t.description);
    t.counterparty = samarkanTeks(t.counterparty);
  }
  if (Array.isArray(salin.jobs)) for (const j of salin.jobs) {
    j.paid_idr = 0;
    j.complaint = samarkanTeks(j.complaint);
    j.next_action = samarkanTeks(j.next_action);
  }
  salin.potensi_gaji = null;
  salin.money_unlocked = false;
  return salin;
}

export function passwordUangCocok(dikirim, env = process.env) {
  const benar = env.LAB_MONEY_PASSWORD || '';
  if (!benar || typeof dikirim !== 'string' || !dikirim) return false;
  const a = Buffer.from(dikirim), b = Buffer.from(benar);
  return a.length === b.length && timingSafeEqual(a, b);
}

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
  if (!passwordUangCocok(request.headers.get('x-lab-money-password'))) {
    return json(200, samarkanDataUang(data));
  }
  data.potensi_gaji = hitungPotensiGaji(data);
  data.money_unlocked = true;
  return json(200, data);
}
