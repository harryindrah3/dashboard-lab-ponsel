// Dimatikan 2026-12-25: cutover dibatalkan Harry, snapshot live akun utama berhenti.
export default function handler(req, res) {
  res.status(410).json({ error: 'terbit_dimatikan', message: 'Dashboard kembali membaca sumber VPS/Hermes.' });
}
