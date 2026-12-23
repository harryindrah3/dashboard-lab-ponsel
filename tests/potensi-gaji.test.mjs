import test from 'node:test';
import assert from 'node:assert/strict';
import { hitungPotensiGaji, samarkanDataUang, passwordUangCocok } from '../lib/data-proxy.js';

const data = {
  generated_at: '2026-12-24T07:23:05+08:00',
  accounts: [{ name: 'Kas Tunai', balance_idr: 2695000 }],
  jobs: [{ id: 1, paid_idr: 285000, complaint: 'LCD Rp285.000', next_action: '' }],
  transactions: [
    { transaction_date: '2026-12-04', kind: 'income', category_code: 'servis', amount_idr: 10405000, description: 'Servis Rp10.405.000', counterparty: '' },
    { transaction_date: '2026-12-05', kind: 'expense', category_code: 'proyek_skb', amount_idr: 1217500, description: '', counterparty: '' },
    { transaction_date: '2026-12-06', kind: 'expense', category_code: 'sparepart', amount_idr: 1257120, description: '', counterparty: '' },
    { transaction_date: '2026-12-07', kind: 'capital', category_code: 'refund_pembelian', amount_idr: 1049225, description: '', counterparty: '' },
    { transaction_date: '2026-12-08', kind: 'draw', category_code: 'pemindahan_dana_khusus', amount_idr: 9580330, description: '', counterparty: '' },
    { transaction_date: '2026-12-09', kind: 'transfer', category_code: null, amount_idr: 135000, description: '', counterparty: '' },
    { transaction_date: '2026-11-30', kind: 'income', category_code: 'servis', amount_idr: 999000, description: '', counterparty: '' },
  ],
};

test('potensi gaji = 100% laba bersih kas bulan berjalan, proyek ikut, modal/penarikan/pindah tidak', () => {
  const gaji = hitungPotensiGaji(data);
  assert.equal(gaji.bulan, '2026-12');
  assert.equal(gaji.pemasukan_idr, 10405000);
  assert.equal(gaji.pengeluaran_idr, 2474620);
  assert.equal(gaji.amount_idr, 7930380);
  assert.equal(gaji.jumlah_transaksi, 3);
  assert.equal(gaji.transaksi_paling_awal, '2026-12-04');
});

test('tanpa password angka uang tidak dikirim', () => {
  const aman = samarkanDataUang(data);
  assert.equal(aman.money_unlocked, false);
  assert.equal(aman.potensi_gaji, null);
  assert.equal(aman.accounts[0].balance_idr, 0);
  assert.equal(aman.jobs[0].paid_idr, 0);
  assert.ok(aman.transactions.every((t) => t.amount_idr === 0));
  assert.ok(!JSON.stringify(aman).includes('10.405.000'));
  assert.ok(!JSON.stringify(aman).includes('285.000'));
});

test('password uang hanya cocok dengan env server', () => {
  assert.equal(passwordUangCocok('benar', { LAB_MONEY_PASSWORD: 'benar' }), true);
  assert.equal(passwordUangCocok('salah', { LAB_MONEY_PASSWORD: 'benar' }), false);
  assert.equal(passwordUangCocok('benar', {}), false);
  assert.equal(passwordUangCocok('', { LAB_MONEY_PASSWORD: 'benar' }), false);
  assert.equal(passwordUangCocok(null, { LAB_MONEY_PASSWORD: 'benar' }), false);
});
