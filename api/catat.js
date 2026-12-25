// Dimatikan 2026-12-25: cutover dibatalkan Harry, pencatatan kembali ke Hermes.
export default function handler(req, res) {
  res.status(410).json({ error: 'catat_dimatikan', message: 'Pencatatan kembali lewat Hermes.' });
}
