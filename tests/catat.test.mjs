import test from 'node:test';
import assert from 'node:assert/strict';
import { handleCatat } from '../lib/catat.js';

const env = { LAB_MONEY_PASSWORD: 'uji-sandi', BLOB_READ_WRITE_TOKEN: 'blob-uji', LAB_QUEUE_TOKEN: 'antrean-uji' };
const post = (body) => new Request('https://labponsel.vercel.app/api/catat', {
  method: 'POST', headers: { 'Content-Type': 'application/json', host: 'labponsel.vercel.app', origin: 'https://labponsel.vercel.app' },
  body: JSON.stringify(body),
});

test('tanpa kata sandi ditolak', async () => {
  const r = await handleCatat(post({ ref: 'DASH-UJI-1', type: 'pemasukan', data: { jumlah: 1000, akun: 'Kas Tunai', kategori: 'servis' } }), env);
  assert.equal(r.status, 401);
});
test('kata sandi salah ditolak', async () => {
  const r = await handleCatat(post({ password: 'salah', ref: 'DASH-UJI-2', type: 'pemasukan', data: { jumlah: 1000, akun: 'Kas Tunai', kategori: 'servis' } }), env);
  assert.equal(r.status, 401);
});
test('data tidak valid ditolak setelah kata sandi benar', async () => {
  const r = await handleCatat(post({ password: 'uji-sandi', ref: 'DASH-UJI-3', type: 'pemasukan', data: { jumlah: -5, akun: 'Kas Tunai', kategori: 'servis' } }), env);
  assert.equal(r.status, 422);
});
test('antrean tanpa token ditolak', async () => {
  const r = await handleCatat(new Request('https://labponsel.vercel.app/api/catat'), env);
  assert.equal(r.status, 401);
});
