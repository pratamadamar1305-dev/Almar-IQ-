# ALMAR IQ — Verified AI

Asisten AI dengan **satu API key, satu provider**: [Experiential Labs](https://platform.experientiallabs.ai/access).
Satu key `xpl_...` membuka **1.200+ model** lewat gateway OpenAI-compatible.

Kalau satu model gagal, limit, atau balas kosong, server otomatis turun ke model
berikutnya di posisi yang sama. Pengguna tidak melihat error selama masih ada satu yang hidup.

```bash
npm install
npm run setup        →  pasang API key (input tersembunyi)
npm start            →  http://localhost:3000   (UI Lumina Nexus langsung tampil)
npm run check        →  cek key + tes model mana yang hidup
```

**Pakai di HP Android (Termux)?** Ada panduan dari nol:
[`PANDUAN-TERMUX.md`](PANDUAN-TERMUX.md) — atau langsung:

```bash
curl -fsSL https://raw.githubusercontent.com/pratamadamar1305-dev/Almar-IQ-/arena/56ee0aef-almar-iq/install-termux.sh -o install-termux.sh && bash install-termux.sh
```

---

## 1. Ambil key (sekali saja, 2 menit)

1. Buka **https://platform.experientiallabs.ai/access**
2. Daftar — bisa pakai Google atau GitHub
3. Buat key di **https://platform.experientiallabs.ai/settings/api-keys**
4. Key-nya berawalan **`xpl_`** dan **cuma ditampilkan sekali** — langsung salin

### Batas paket Free (angka resmi)

| Hal | Free |
|---|---|
| Model inti $0 | **3 saja**: `gpt-6-luna`, `deepseek-v4.1-flash-1017`, `clef` |
| Token harian | **1.000.000** token (input + output digabung), dipakai **bersama** ketiga model itu |
| Reset | **00:00 UTC** = **07:00 WIB** |
| Batas per model | **10 permintaan/menit** · **250.000 token/menit** (per model) |
| Batas global akun | **240 permintaan/menit** · **4.000.000 token/menit** (semua model) |
| Model lain (1.225 sisanya) | bayar per token dari saldo kredit — **tidak** kena batas harian Free |
| Kredit bulanan | **tidak ada** (Rp0 saldo) |

> ⚠️ **Penting:** akses model inti $0 butuh **verifikasi kartu** ($1 hold, otomatis
> dilepas lagi). Verifikasi email saja tidak cukup. Tanpa kartu, semua model jadi
> bayar-per-token dan saldo lu $0 → praktis tidak bisa dipakai.
>
> ⚠️ Label "**100% off**" pada halaman pricing **bukan** $0. Itu diskon 100% dari
> harga, tapi tetap dipotong dari saldo kredit. Yang benar-benar $0 hanya 3 model
> di atas. Angka ini dicek 12 Des 2026 — bisa berubah, cek ulang di
> https://www.experientiallabs.ai/pricing

## 2. Pasang key

### Cara cepat (disarankan)

```bash
npm run setup
```

Skrip ini:

- minta key lu dengan **input tersembunyi** — tidak muncul di layar,
  tidak masuk riwayat terminal (`~/.bash_history` / `~/.zsh_history`)
- tidak pernah mencetak key utuh, hanya 4 huruf terakhir
- menulis `.env` dengan izin **600** (hanya kamu yang bisa membaca)
- memastikan `.env` ada di `.gitignore`, dan memperingatkan kalau
  ternyata `.env` sudah terlanjur dilacak git
- langsung menawarkan tes koneksi

### Cara manual

Buat file bernama **`.env`** (titik di depan, tanpa `.example`), isi satu baris:

```
EXPERIENTIAL_API_KEY=xpl_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Lalu:

```bash
npm run check        # harus muncul ✅ di katalog + beberapa model
npm start            # → http://localhost:3000
```

`.env` sudah masuk `.gitignore` — tidak akan ikut ter-commit.

> **Kenapa tidak lewat chat?** Apa pun yang ditempel di jendela chat tersimpan
> di riwayat percakapan dan tidak bisa "dihapus dari ingatan". Key yang sudah
> masuk chat harus dianggap bocor. `npm run setup` menghindari itu sepenuhnya:
> key berpindah dari clipboard lu langsung ke file `.env` di komputer lu.

**Jangan** taruh key di `ALMAR_IQ_Secure.html`, JavaScript frontend, atau `localStorage`.
Semua yang ada di browser bisa dibaca siapa pun yang membuka halaman. Key hanya hidup di `.env`
sisi server, dan server sudah memblokir `/.env` lewat HTTP (`curl localhost:3000/.env` → **404**).

---

## 3. Endpoint

| Endpoint | Fungsi |
|---|---|
| `GET /api/health` | status server, key terbaca atau belum, jumlah posisi & slot |
| `GET /api/lineup` | 11 posisi + daftar model tiap posisi (ditandai gratis/kredit) |
| `POST /api/chat` | kirim pesan, terima jawaban |
| `POST /api/calculate` | kalkulator aman (tanpa `eval`) |

**Frontend `ALMAR_IQ_Secure.html` tetap kompatibel tanpa diubah** — server menerjemahkan kirimannya:

| Kiriman frontend | Diterjemahkan jadi |
|---|---|
| `mode: "coding"` | posisi **Tangan · koding** |
| `mode: "general"` | posisi **Kapten · serba bisa** |
| `think: true` + general | posisi **Otak · penalaran berat** |
| `detail: true` | instruksi lebih mendalam + jatah token naik ke 4.000 |
| `think: true` | instruksi penalaran bertahap (periksa ulang angka & langkah) |
| `model: "..."` | paksa satu slug model tertentu |

Respons: `{ answer, verified, source, meta: { provider, position, slot, model, gratis, latencyMs, attempts, usage } }`

### Variabel opsional

| Variabel | Default | Fungsi |
|---|---|---|
| `PORT` | `3000` | port server |
| `HOST` | `127.0.0.1` | isi `0.0.0.0` untuk bisa diakses perangkat lain di Wi-Fi |
| `BUKA_BROWSER` | mati | isi `1` untuk otomatis membuka browser (enak di Termux) |
| `HANYA_MODEL_GRATIS` | mati | isi `1` untuk hanya memakai model $0 |
| `MAX_OUTPUT_TOKENS` | `1500` | batas panjang jawaban |
| `TEMPERATURE` | `0.2` | kreativitas jawaban |

---

## 4. Mode hemat: model gratis saja

Set di `.env`:

```
HANYA_MODEL_GRATIS=1
```

Dengan ini server **hanya** memakai model berbiaya $0. Model berbayar dilewati walaupun
antreannya habis — jadi kredit tidak pernah tersentuh.

---

## 5. Lineup (11 posisi)

| Posisi | Dipakai untuk |
|---|---|
| 🎖️ Kapten | serba bisa, dipanggil paling sering |
| 🧠 Otak | logika, matematika, analisis berlapis |
| 💻 Tangan | koding, refactor, debugging |
| 🔎 Pencari | riset, rangkum sumber, bandingkan fakta |
| 👁️ Mata | gambar, screenshot, PDF |
| ✍️ Penulis | copywriting, ringkas, terjemah |
| 🛶 Dayung | dokumen panjang (konteks 1M+) |
| ⚡ Kilat | jawaban tercepat, latensi rendah |
| 🧹 Sapu | klasifikasi, sentimen, batch |
| 📦 Gudang | volume besar, biaya per token terkecil |
| 🛟 Pengganti | cadangan kalau posisi lain limit semua |

Lihat daftar model lengkap: `curl localhost:3000/api/lineup`

---

## 6. Kalau bermasalah

| Gejala | Artinya |
|---|---|
| `Key: ❌ belum ada` | file `.env` belum dibuat atau namanya salah (harus `.env`) |
| `❌ key DITOLAK (401/403)` | key salah salin atau sudah dicabut → buat baru |
| `402` | butuh kredit → pakai `HANYA_MODEL_GRATIS=1` |
| `404` | slug model tidak ada di katalog → jalankan `npm run check` |
| `Connection error` | jaringan/DSN bermasalah, bukan key |

---

## 7. Keamanan

1. Key hanya di `.env`. Tidak pernah di HTML, JS frontend, atau `localStorage`.
2. `.gitignore` sudah memblokir `.env`, `.env.*`, `*.pem`, `*.key`, `node_modules/`.
3. `/.env`, `/server.js`, `/package.json`, `/node_modules/*` diblokir di level HTTP (404).
4. Kalau sebuah key pernah tampil di chat, screenshot, atau repo publik — anggap bocor:
   hapus di dashboard lalu buat yang baru.
