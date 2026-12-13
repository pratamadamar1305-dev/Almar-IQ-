# ALMAR IQ v6.3 — Verified AI + Agent lokal

Asisten AI dengan **satu API key, satu gateway**.

UI ada di `app.html`: satu file, **tanpa CDN, tanpa font eksternal, tanpa gambar**.
Jalan penuh offline di Termux, dan memuat dalam hitungan milidetik walau lewat 3G.

Antarmuka bersifat **editorial-teknis**: netral hangat + satu aksen amber,
tipografi serif untuk judul, mono untuk metadata. Tanpa gradient dekoratif,
tanpa efek glow, tanpa ilustrasi vektor generik.

Semua gateway di bawah ini OpenAI-compatible, jadi cukup ganti `baseURL` + key:

| Provider | Base URL | Key | Catatan |
|---|---|---|---|
| **freeLLMAPI** | `http://127.0.0.1:3001/v1` | `freellmapi-…` | 485 model $0, jalan lokal di HP, tanpa kartu |
| **OpenRouter** | `https://openrouter.ai/api/v1` | `sk-or-v1-…` | model `:free` tanpa kartu · 20 req/menit |
| **Kilo AI Gateway** | `https://ai-gateway.kilo.ai/api/v1` | `kilo-…` | 380+ model · 200 req/jam |
| **Vercel AI Gateway** | `https://ai-gateway.vercel.sh/v1` | `AI_GATEWAY_API_KEY` | $5 kredit/bulan, **wajib kartu** |
| **Experiential Labs** | `https://api.experientiallabs.ai/v1` | `xpl_…` | 1.200+ model, model $0 butuh verifikasi kartu |

Kalau satu model gagal, limit, atau balas kosong, server otomatis turun ke model
berikutnya di posisi yang sama. Pengguna tidak melihat error selama masih ada satu yang hidup.

```bash
npm install
npm run setup        →  pilih provider + pasang API key (input tersembunyi)
npm run check        →  cek key + tes satu model per posisi
npm run models       →  lihat id model yang BENAR-BENAR ada di provider itu
npm start            →  http://localhost:3000
```

### Halaman

| URL | Isi |
|---|---|
| `/` | **UI baru** — obrolan, pemilih 11 posisi, toggle Think/Detail/General/Coding |
| `/models` | katalog model gateway + status lineup + panduan perbaikan |
| `/agent` | halaman agent lokal (loop alat) |
| `POST /api/agent` | jalankan tugas agent — balasan NDJSON per langkah |
| `POST /api/agent/izin` | setujui/tolak satu aksi yang menunggu |
| `POST /api/agent/undo` | kembalikan semua file yang diubah sesi terakhir |
| `GET /api/agent/info` | folder kerja, batas, daftar alat |
| `/secure` | UI Lumina Nexus lama (2,2 MB, pakai CDN) — masih ada |
| `/classic` | `index.html` polos versi lama |
| `/allstar` | halaman ringkasan lineup |

### Yang bisa dilakukan di UI

- 11 posisi di panel kiri (jadi laci di HP) + mode Otomatis
- Enter kirim, Shift+Enter baris baru; tombol kirim berubah jadi **berhenti** saat memproses
- Markdown: judul, daftar, tabel, kutipan, blok kode dengan tombol **salin**
- Tombol **ulangi** muncul kalau jawaban gagal
- Tema terang/gelap mengikuti sistem, bisa dipaksa dan tersimpan
- `Ctrl/Cmd + K` = percakapan baru
- Halaman **Katalog model**: cari id, tandai model yang tidak ada / sedang cooldown, klik untuk menyalin id
- Indikator proses menampilkan posisi aktif, detik berjalan, dan pesan saat antrean melambat
- Tombol lompat ke pesan terbaru saat membaca riwayat panjang
- Tab **Agent**: log langkah demi langkah (pikir → alat → hasil), kotak izin
  untuk tiap perubahan, tombol hentikan yang selalu pulih

Riwayat percakapan dan preferensi disimpan di `localStorage` perangkat, bukan di server.

**Pakai di HP Android (Termux)?** Panduan dari nol: [`PANDUAN-TERMUX.md`](PANDUAN-TERMUX.md)

---

## 1. Pilih provider

Semua konfigurasi ada di satu file: **`providers.mjs`**. Provider dipilih urutan ini:

1. `PROVIDER=…` di `.env` (paling jelas)
2. kalau tidak diisi, dikenali otomatis dari bentuk key
   (`xpl_…` → Experiential, `freellmapi-…` → freeLLMAPI, `sk-or-…` → OpenRouter, `kilo-…` → Kilo)
3. kalau tetap ragu → Experiential Labs

`<NAMA>_BASE_URL` bisa menimpa alamat, misal `FREELMAPI_BASE_URL=http://192.168.1.10:3001/v1`
kalau freeLLMAPI jalan di perangkat lain.

### freeLLMAPI (paling murah: $0, jalan di HP)

```bash
# di Termux, sesi terpisah
cd ~/freellmapi
npm run dev -w server          # → http://127.0.0.1:3001/v1

# di folder ALMAR IQ
npm run setup                  # pilih nomor 2 (freeLLMAPI)
```

Ambil key di dashboard `http://127.0.0.1:5173/keys` (header halaman Keys).
`.env` hasilnya:

```
FREELMAPI_API_KEY=freellmapi-...
PROVIDER=freellmapi
```

Batasnya apa? freeLLMAPI cuma penerus: limit per model ikut provider upstream,
jadi kalau satu model kena 429/402 server pindah model lain otomatis.

### OpenRouter (tanpa kartu, paling praktis kalau tidak mau jalankan apa pun)

```bash
npm run setup                  # pilih nomor 3
```

Key dari https://openrouter.ai/keys → `.env`: `OPENROUTER_API_KEY=sk-or-v1-...`
Free tier: 20 req/menit, 50 req/hari (jadi 1.000/hari setelah top-up $10 sekali).
Semua model di lineup sudah memakai sufiks `:free` jadi tidak menyentuh kredit.

### Kilo (tanpa akun sama sekali, 200 req/jam)

```bash
npm run setup                  # pilih nomor 4, Enter kosong = mode anonim
```

### Experiential Labs (paling banyak model, tapi butuh kartu)

Tanpa verifikasi kartu, semua model jadi bayar-per-token dan saldo Rp0 →
praktis tidak bisa dipakai. Model $0 hanya 3: `gpt-6-luna`,
`deepseek-v4.1-flash-1017`, `clef`. Detail: https://www.experientiallabs.ai/pricing

---

## 2. Pasang key

### Cara cepat (disarankan)

```bash
npm run setup
```

Skrip ini:

- menanyakan provider mana yang dipakai
- minta key dengan **input tersembunyi** — tidak muncul di layar,
  tidak masuk riwayat terminal (`~/.bash_history` / `~/.zsh_history`)
- tidak pernah mencetak key utuh, hanya 4 huruf terakhir
- menulis `.env` dengan izin **600** (hanya kamu yang bisa membaca)
- memastikan `.env` ada di `.gitignore`, dan memperingatkan kalau
  ternyata `.env` sudah terlanjur dilacak git
- langsung menawarkan tes koneksi

### Cara manual

Buat file bernama **`.env`** (titik di depan, tanpa `.example`):

```
PROVIDER=freellmapi
FREELMAPI_API_KEY=freellmapi-...
```

Lalu:

```bash
npm run check        # harus muncul ✅ per posisi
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

## 3. Agent lokal (v6.3)

Agent mengerjakan tugas di **folder nyata** — baca, cari, ubah file, jalankan
perintah — lalu lanjut sendiri sampai selesai. Semua terjadi di mesinmu:

```
tanpa koneksi ke Notion / Dropbox / GitHub / layanan lain
tanpa telemetri, tanpa CDN, tanpa API luar (selain gateway model)
tidak menulis ke /tmp (Termux tidak punya /tmp)
```

Buka `http://localhost:3000/agent` atau klik **Agent** di rail.

### Cara kerjanya

```
tugas masuk
   ├─ file yang kamu sebut dibaca dulu (tanpa menebak)
   ├─ model menulis RENCANA 2–6 langkah → kamu lihat progresnya
   ├─ satu langkah = satu balasan; aksi baca jalan paralel
   ├─ tulis / ubah / jalan → butuh izinmu (lihat tabel di bawah)
   ├─ teks model mengalir per potongan, bukan menunggu kosong
   ├─ setiap file disalin dulu → bisa dibatalkan satu klik
   └─ selesai → sintaks .js/.mjs diverifikasi otomatis
```

| Alat | Fungsi |
|---|---|
| `baca` | isi file + nomor baris |
| `cari` | regex di seluruh proyek, bisa disaring ekstensi |
| `daftar` | isi folder + ukuran file |
| `tulis` / `ubah` | buat/timpa file, atau ganti satu potongan (harus unik) |
| `jalan` | perintah shell di folder kerja |
| `rencana` / `jawab` | catat progres, akhiri tugas |

Kalau file tidak ditemukan, agent diberi saran nama yang mirip — bukan
menebak buta. Kalau model mengulang aksi yang sama, dia diingatkan untuk
ganti cara, bukan dibiarkan berputar sampai batas langkah.

### Batalkan perubahan

Setiap file disalin ke checkpoint sebelum diubah. Di akhir tugas ada tombol
**Batalkan semua perubahan** — mengembalikan isi file, dan menghapus file
yang baru dibuat agent. Tidak ada yang hilang diam-diam.

| Tingkat izin | Artinya |
|---|---|
| **Tanya dulu** (default) | setiap tulis file & perintah shell menunggu persetujuanmu |
| **Langsung jalan** | perubahan dieksekusi tanpa bertanya — hanya kalau kamu sudah yakin |
| **Baca saja** | tulis & perintah ditolak otomatis |

Yang **tidak pernah** bisa dilakukan agent:

- keluar dari folder kerja (path dikurung, `../` ditolak)
- membaca `.env`, kunci privat, `.git`, `.ssh`, `.netrc` — **API key kamu tidak
  pernah masuk ke konteks model**
- perintah berbahaya (`rm -rf /`, `sudo`, `curl | sh`, fork bomb, `mkfs`) —
  ditolak tanpa melihat izin

Folder kerja default = folder tempat `node server.js` dijalankan. Mau menggarap
folder lain:

```bash
AGENT_ROOT=~/proyek-lain npm start
```

Batas: 16 langkah · 4 aksi per balasan · 200 KB per baca · 400 KB per tulis ·
6.000 karakter keluaran perintah. Semua bisa dilihat lewat `GET /api/agent/info`.

## 4. Endpoint

| Endpoint | Fungsi |
|---|---|
| `GET /api/health` | status server, provider aktif, key terbaca atau belum, daftar gateway, cooldown |
| `GET /api/models` | katalog asli dari `/v1/models` + diff lineup (`?refresh=1` untuk paksa) |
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
| `position: "tangan"` | paksa satu posisi lineup |

Respons: `{ answer, verified, source, meta: { provider, position, slot, model, gratis, latencyMs, attempts, usage } }`

### Variabel opsional

| Variabel | Default | Fungsi |
|---|---|---|
| `PROVIDER` | otomatis | `freellmapi` · `openrouter` · `kilo` · `vercel` · `experiential` |
| `<NAMA>_BASE_URL` | dari `providers.mjs` | menimpa alamat gateway |
| `PORT` | `3000` | port server |
| `HOST` | `127.0.0.1` | isi `0.0.0.0` untuk bisa diakses perangkat lain di Wi-Fi |
| `BUKA_BROWSER` | mati | isi `1` untuk otomatis membuka browser (enak di Termux) |
| `HANYA_MODEL_GRATIS` | mati | isi `1` untuk hanya memakai model $0 |
| `MAX_OUTPUT_TOKENS` | `1500` | batas panjang jawaban |
| `TEMPERATURE` | `0.2` | kreativitas jawaban |

---

## 5. Mode hemat: model gratis saja

```
HANYA_MODEL_GRATIS=1
```

Server **hanya** memakai model berbiaya $0. Model berbayar dilewati walaupun
antreannya habis — jadi kredit tidak pernah tersentuh. Di freeLLMAPI/Kilo semua
model sudah $0, jadi flag ini praktis tidak berpengaruh.

---

## 6. Lineup (11 posisi)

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

Daftar model per posisi berbeda untuk tiap provider — lihat `providers.mjs`,
atau `curl localhost:3000/api/lineup`. Halaman ringkasan: `npm run lineup` → `allstar.html`.

---

## 7. Kalau bermasalah

| Gejala | Artinya |
|---|---|
| `Key: ❌ belum ada` | `.env` belum dibuat, namanya salah (harus `.env`), atau nama variabel tidak cocok |
| `❌ key DITOLAK (401/403)` | key salah salin atau sudah dicabut → buat baru |
| `402` di **semua** model | billing/verifikasi provider, **bukan** key. Ganti provider atau isi kredit |
| `404` di **semua** model | lineup tidak cocok dengan provider → `npm run models` |
| `Connection error` (freeLLMAPI) | servernya belum jalan → `cd ~/freellmapi && npm run dev -w server` |
| `Connection error` (lainnya) | jaringan bermasalah, bukan key |
| `429` | limit sesaat — server pindah model sendiri, atau tunggu |

---

## 8. Keamanan


1. Key hanya di `.env`. Tidak pernah di HTML, JS frontend, atau `localStorage`.
2. `.gitignore` sudah memblokir `.env`, `.env.*`, `*.pem`, `*.key`, `node_modules/`.
3. `/.env`, `/server.js`, `/package.json`, `/node_modules/*` diblokir di level HTTP (404).
4. Kalau sebuah key pernah tampil di chat, screenshot, atau repo publik — anggap bocor:
   hapus di dashboard lalu buat yang baru.
5. Agent tidak bisa membaca `.env`, `*.pem`, `*.key`, `.ssh/`, `.git/` — difilter di
   `agent.mjs` sebelum menyentuh disk, bukan sesudah.
6. Perintah shell dari agent ditolak kalau mengandung pola destruktif, dan selalu
   berjalan dengan `cwd` = folder kerja (tidak bisa keluar lewat path).
