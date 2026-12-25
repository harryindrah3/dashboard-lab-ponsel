# dashboard-lab-ponsel
Dashboard admin Lab Ponsel - servis HP dan laptop

Pencatatan lewat akun utama Muse Direktur Umum (chat utama/WhatsApp Harry)
sejak cutover 2026-12-25. Dashboard menampilkan snapshot terbit
`data/dashboard-data.js` dari database akun utama; perbarui file itu tiap
pencatatan final lalu push repo ini. Bukan realtime langsung dari database.

Catat lewat dashboard (2026-12-25): tombol Catat (servis masuk, pemasukan,
pengeluaran/modal/penarikan, ubah status, pribadi, rumah) dengan kata sandi
tulis yang diperiksa server di `/api/catat` (env LAB_MONEY_PASSWORD).
Perintah terverifikasi masuk antrean Blob privat; akun utama mengambil antrean
dengan token antrean server, menulis final, lalu menerbitkan snapshot.
Pribadi/rumah terpisah dan tidak tampil di dashboard publik.
