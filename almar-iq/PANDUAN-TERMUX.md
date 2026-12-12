# ALMAR IQ di Termux (Android)

Panduan dari nol: belum punya apa-apa → aplikasi jalan di HP.

Waktu yang dibutuhkan: **±10 menit** (paling lama di `npm install`, tergantung HP).

---

## 0. Yang perlu disiapkan

| Hal | Keterangan |
|---|---|
| HP Android | versi 7 ke atas |
| Internet | Wi-Fi disarankan (unduhan ±5 MB + npm ±20 MB) |
| Ruang penyimpanan | minimal **300 MB** bebas |
| Aplikasi **Termux** | **wajib dari F-Droid**, lihat catatan di bawah |

> ### ⚠️ Penting: jangan pakai Termux dari Play Store
> Versi Play Store sudah **tidak dirawat** sejak 2020 dan sering gagal `pkg install`.
>
> Pasang dari salah satu ini:
> - **F-Droid**: https://f-droid.org/packages/com.termux/
> - **GitHub release**: https://github.com/termux/termux-app/releases
>
> Kalau sudah terlanjur punya yang Play Store: hapus dulu, baru pasang yang F-Droid.
> Data di dalamnya akan hilang — tapi kita mulai dari nol, jadi tidak masalah.

---

## 1. Buka Termux, siapkan paket dasar

Ketuk ikon Termux. Ketik satu perintah ini, tekan Enter, tunggu selesai (±2–4 menit):

```bash
pkg update -y && pkg upgrade -y
```

Kalau muncul pertanyaan soal config file, pilih **Y** (atau ketik `Y` lalu Enter).

Lalu pasang yang dibutuhkan:

```bash
pkg install -y nodejs-lts git curl
```

Cek berhasil:

```bash
node --version
```

Harus keluar **v18** atau lebih tinggi. Kalau muncul `v22.x` atau `v20.x`, bagus.

---

## 2. Pasang ALMAR IQ

### Cara tercepat — satu perintah

```bash
curl -fsSL https://raw.githubusercontent.com/pratamadamar1305-dev/Almar-IQ-/arena/56ee0aef-almar-iq/install-termux.sh -o install-termux.sh && bash install-termux.sh
```

Skrip itu otomatis:

1. memeriksa Termux
2. memasang paket yang kurang
3. mengunduh kode (coba `git clone` → `tar.gz` → `zip` sampai berhasil)
4. menjalankan `npm install`
5. menjalankan pemasang API key
6. menawarkan langsung menyalakan server

### Kalau `curl` gagal (repo belum ada di branch itu)

Unduh manual lewat browser:

1. Buka di Chrome:
   `https://codeload.github.com/pratamadamar1305-dev/Almar-IQ-/tar.gz/refs/heads/arena/56ee0aef-almar-iq`
2. File masuk ke `Downloads`
3. Kembali ke Termux:

```bash
termux-setup-storage          # izinkan akses file (cuma sekali)
cd ~ && tar xzf ~/storage/downloads/Almar-IQ-*.tar.gz
cd Almar-IQ-*/
cd almar-iq && npm install
```

### Kalau lu masih punya file ZIP-nya

Kalau `Almar newest.zip` masih ada di HP:

```bash
pkg install -y unzip
termux-setup-storage
mkdir -p ~/almar && cd ~/almar
unzip ~/storage/downloads/"Almar newest.zip"
cd ALMAR-IQ
npm install
```

Tapi perhatikan: **isi zip itu versi lama** — belum ada `providers.mjs`,
`env.mjs`, dan `models.mjs`. Kalau pakai jalur ini, salin juga `providers.mjs`,
`env.mjs`, `models.mjs`, `server.js`, `check-keys.js`, dan `setup.mjs` dari repo,
atau cukup pakai cara di atas saja.

---

## 3. Pasang API key

Sekarang ada **5 pilihan gateway**. Kalau belum tahu mau yang mana, baca tabel ini dulu:

| Gateway | Butuh apa | Cocok kalau |
|---|---|---|
| **freeLLMAPI** | jalankan server kecil di HP (sekali setup) | mau gratis total, tanpa kartu, tanpa daftar |
| **OpenRouter** | daftar gratis, tanpa kartu | mau simpel, tidak mau jalankan apa pun |
| **Kilo** | tidak perlu akun | cuma mau coba cepat |
| **Vercel** | kartu | sudah punya akun Vercel |
| **Experiential** | kartu ($1 hold) | butuh model kelas atas |

```bash
cd ~/Almar-IQ-/almar-iq     # sesuaikan kalau foldernya lain
npm run setup
```

Skrip akan menampilkan daftar provider, ketik nomornya, lalu tempel key
(tekan lama di layar Termux → **Paste**), Enter. Layar cuma menampilkan
titik-titik — itu normal.

### Kalau pilih freeLLMAPI

freeLLMAPI harus jalan dulu di **sesi Termux terpisah**:

```bash
# sesi 1 — freeLLMAPI
cd ~/freellmapi
npm run dev -w server            # API di http://127.0.0.1:3001/v1

# sesi 2 — ALMAR IQ
cd ~/Almar-IQ-/almar-iq
npm run setup                    # pilih nomor 2 (freeLLMAPI)
npm run check
npm start
```

Key diambil dari dashboard `http://127.0.0.1:5173/keys` — tampil di header
halaman **Keys**. Key ini disimpan di database freeLLMAPI, **bukan** di `.env`,
jadi tidak bisa di-`grep`. Kalau dashboard blank di HP (masalah Vite yang dikenal),
pakai salah satu jalan ini:

1. Buka dashboard dari laptop di Wi-Fi yang sama:
   `HOST=0.0.0.0 npm run dev -w client` di Termux, lalu buka `http://<IP-HP>:5173/keys`
2. Atau jalankan `npm run build -w client` lalu
   `NODE_ENV=production npm run dev -w server` — dashboard ikut disajikan server production
3. Terakhir, cek API-nya hidup (kalau ini gagal, masalahnya bukan dashboard):

   ```bash
   curl -s http://127.0.0.1:3001/v1/models | head -c 200
   ```

Hasil `.env`:

```
FREELMAPI_API_KEY=freellmapi-...
PROVIDER=freellmapi
```

> ⚠️ Dashboard `:5173` (Vite) berat di HP dan mati kalau Termux di-sleep.
> Untuk sehari-hari cukup API-nya saja (`npm run dev -w server`).

### Kalau pilih OpenRouter / Kilo / Vercel / Experiential

Ikuti saja prompt-nya. Yang perlu diingat:

- **OpenRouter** — key `sk-or-v1-...` dari https://openrouter.ai/keys, tanpa kartu
- **Kilo** — Enter kosong saat diminta key = mode anonim (200 req/jam)
- **Vercel** — wajib daftar kartu, dapat $5 kredit/bulan
- **Experiential** — model gratis core (`gpt-6-luna`, `deepseek-v4.1-flash-1017`, `clef`)
  butuh **verifikasi kartu** ($1 hold, otomatis dilepas). Tanpa itu setiap
  request kena `402` karena saldo kredit $0.

---

## 4. Nyalakan

```bash
npm start
```

Terbuka di `localhost:3000`. Buka Chrome di HP, ketik `localhost:3000`.

Yang muncul: **UI baru** (satu file, tanpa CDN — ringan di HP):

| Halaman | Isi |
|---|---|
| `/` | obrolan + pemilih 11 posisi + toggle General/Coding/Think/Detail |
| `/models` | katalog model gateway, slot yang bakal 404 ditandai merah |
| `/secure` | UI Lumina Nexus lama (2,2 MB, pakai CDN — berat, tapi masih ada) |
| `/allstar` | ringkasan lineup |

Di HP, tombol ☰ kiri atas membuka sidebar posisi. Tema terang/gelap
disimpan di perangkat.

**Otomatis buka browser** (biar tidak perlu ketik URL):

```bash
BUKA_BROWSER=1 npm start
```

---

## 5. Perintah sehari-hari

| Perintah | Fungsi |
|---|---|
| `npm start` | nyalakan server |
| `npm run check` | tes key + satu model per posisi |
| `npm run models` | daftar id model yang benar-benar ada di provider aktif |
| `npm run setup` | ganti API key |
| `npm run lineup` | regenerasi `allstar.html` dari lineup |
| `npm run models` | cek id model yang tersedia di gateway |
| `Ctrl+C` | matikan server |

Supaya tidak perlu `cd` terus, buat alias:

```bash
echo 'alias almar="cd ~/Almar-IQ-/almar-iq && npm start"' >> ~/.bashrc
source ~/.bashrc
```

Sekarang cukup ketik `almar`.

---

## 6. Buka dari HP atau laptop lain (Wi-Fi sama)

```bash
HOST=0.0.0.0 npm start
```

Cari IP HP lu:

```bash
ifconfig wlan0 | grep inet
```

Hasilnya seperti `inet 192.168.1.37`. Di laptop, buka:

```
http://192.168.1.37:3000
```

> Ini membuka server ke seluruh jaringan Wi-Fi. Jangan lakukan di Wi-Fi publik
> (kafe, bandara, kos bersama) — siapa pun di jaringan itu bisa memakai kuota key lu.

---

## 7. Supaya tetap hidup

Android akan **membekukan Termux** kalau layar mati atau app-nya di-background.
Server ikut mati. Ini bukan bug ALMAR IQ.

### a. Izinkan baterai tanpa batas

1. Setelan Android → **Apps** → **Termux** → **Battery** → pilih **Unrestricted**
2. Di beberapa HP: **Setelan → Battery → Battery optimization → Termux → Don't optimize**

Nama menunya beda-beda per merek (Xiaomi: *Autostart* + *Battery saver → No restrictions*;
Samsung: *Sleeping apps → Hapus Termux dari daftar*).

### b. Ambil wake-lock

```bash
pkg install -y termux-api
```

Di toolbar Termux (geser dari kiri): **More → Keep screen on**, atau jalankan:

```bash
termux-wake-lock
```

### c. Jalankan di tmux

Biarpun Termux ditutup, server tetap jalan selama app-nya hidup:

```bash
pkg install -y tmux
tmux new -s almar
cd ~/Almar-IQ-/almar-iq && npm start
# keluar dari tmux tanpa mematikan server:  Ctrl+B, lalu D
# masuk lagi nanti:                          tmux attach -t almar
```

### d. Nyalakan otomatis saat HP boot

1. Pasang **Termux:Boot** dari F-Droid
2. Buka aplikasinya **sekali** (supaya Android mendaftarkannya)
3. Buat skrip:

```bash
mkdir -p ~/.termux/boot
cat > ~/.termux/boot/almar.sh <<'EOF'
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
cd $HOME/Almar-IQ-/almar-iq && nohup node server.js > $HOME/almar.log 2>&1 &
EOF
chmod +x ~/.termux/boot/almar.sh
```

---

## 8. Kalau ada masalah

| Gejala | Sebab & solusi |
|---|---|
| **`CANNOT LINK EXECUTABLE "curl": cannot locate symbol "SSL_set_quic_tls_early_data_enabled"`** | **lihat bagian 8b di bawah — ini error paling sering** |
| `pkg: command not found` | lu pakai Termux Play Store → pasang dari F-Droid |
| `dpkg was interrupted` | jalankan `dpkg --configure -a` dulu |
| `pkg install` gagal terus | `pkg update -y` dulu, atau ganti mirror: `termux-change-repo` |
| `node: command not found` | `pkg install nodejs-lts` |
| `npm install` macet / `ETIMEDOUT` | internet lemah → `npm install --no-audit --no-fund --fetch-timeout=120000` |
| `ENOSPC` saat npm install | penyimpanan penuh → `npm cache clean --force`, hapus file lain |
| `EACCES` saat npm | jangan pakai `sudo` (di Termux tidak ada) → `pkg install nodejs-lts` ulang |
| `npm start` tapi browser kosong | pastikan Chrome dibuka ke `localhost:3000`, bukan `0.0.0.0` |
| UI terbuka tapi chat error `402` | kredit habis / kartu belum diverifikasi |
| chat error `401` | key salah → `npm run setup` |
| `Connection error` di `npm run check` | internet mati, atau DNS bermasalah |
| server mati sendiri | Android membekukan Termux → lihat bagian 7 |

---

## 8b. `cannot locate symbol "SSL_set_quic_tls_early_data_enabled"`

Ini **error paling umum di Termux**, dan sama sekali bukan masalah ALMAR IQ.

**Penyebabnya:** Termux itu *rolling release* — semua paket harus naik versi
bersamaan. Kalau `libcurl` sudah diperbarui tapi `libopenssl` masih lama,
`curl` ketinggalan simbol dan langsung mati. Ini disebut **partial upgrade**,
dan Termux **tidak mendukungnya**.

Yang bikin repot: `pkg` sendiri memakai `curl`, jadi begitu `curl` rusak,
`pkg update` dan `pkg install` ikut mati — padahal itu yang seharusnya
memperbaiki. Makanya harus lewat `apt`, yang memakai GnuTLS (bukan libcurl).

### Perbaikan (satu kali, butuh internet)

```bash
apt update
apt full-upgrade -y
curl --version
```

Kalau muncul pertanyaan config `(Y/I/N/O/D/Z)`, **tekan Enter** saja.

### Kalau `apt` bilang dpkg terputus

```bash
dpkg --configure -a
apt update && apt full-upgrade -y
```

### Kalau `apt update` gagal soal mirror

```bash
termux-change-repo
```

Pilih **Mirror group → All**, lalu `apt update` lagi.
Alternatif tanpa menu:

```bash
echo "deb https://packages.termux.dev/apt/termux-main stable main" > "$PREFIX/etc/apt/sources.list"
apt update && apt full-upgrade -y
```

### Kalau `apt full-upgrade` bilang **"0 upgraded, 0 newly installed"** tapi curl tetap rusak

Ini kasus khusus: **mirror lu basi**. apt mengira semuanya sudah terbaru karena
index paketnya menunjuk ke versi lama, padahal `libcurl` yang terpasang sudah
minta OpenSSL lebih baru.

**Cara termudah** — pakai skrip diagnosa (tidak mengubah apa pun kalau `--cek`):

```bash
wget -qO fx.sh https://raw.githubusercontent.com/pratamadamar1305-dev/Almar-IQ-/arena/56ee0aef-almar-iq/fix-termux.sh
bash fx.sh --cek      # lihat dulu apa yang salah
bash fx.sh            # baru perbaiki
```

Skrip itu otomatis: ganti mirror → `apt update` → `apt install --reinstall
openssl libcurl` → `apt full-upgrade` → verifikasi, dengan 3 mirror cadangan.

**Cara manual:**

```bash
# 1. ganti ke mirror resmi
cp "$PREFIX/etc/apt/sources.list" "$PREFIX/etc/apt/sources.list.bak"
echo "deb https://packages.termux.dev/apt/termux-main stable main" > "$PREFIX/etc/apt/sources.list"

# 2. bersihkan index lama
apt clean

# 3. segarkan
apt update

# 4. paksa versi sinkron
apt install --reinstall openssl libcurl

# 5. cek
curl --version
```

Kalau `packages.termux.dev` juga gagal, coba mirror lain:

```bash
echo "deb https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main stable main" > "$PREFIX/etc/apt/sources.list"
apt update && apt install --reinstall openssl libcurl
```

### Kalau masih rusak

```bash
apt install --reinstall openssl libcurl libngtcp2 libssh2
```

Atau kalau `apt` juga ikut bermasalah, pasang manual dari paket `.deb`:

```bash
cd /tmp
apt download openssl
apt install --reinstall ./openssl_*_aarch64.deb
```

### Jalur pintas: pakai `wget`

`wget` **tidak** memakai `libcurl`, jadi tetap hidup walau `curl` mati.
Untuk mengunduh installer:

```bash
pkg install -y wget
wget -qO i.sh https://raw.githubusercontent.com/pratamadamar1305-dev/Almar-IQ-/arena/56ee0aef-almar-iq/install-termux.sh
bash i.sh
```

> **Aturan emas Termux:** jangan pernah memasang satu paket tanpa
> `apt full-upgrade` dulu. Itulah yang memicu error ini.
>
> Installer ALMAR IQ (`install-termux.sh`) sekarang **mendeteksi sendiri**
> kondisi ini: kalau `curl` rusak, dia menjalankan `dpkg --configure -a`,
> `apt update`, `apt full-upgrade`, lalu pindah ke `wget` kalau perlu —
> jadi lu tetap bisa lanjut.

---

### Cek cepat semuanya sehat

```bash
cd ~/Almar-IQ-/almar-iq
node --version            # harus >= 18
npm run check             # key + model
curl localhost:3000/api/health
```

---

## 9. Keamanan

| Hal | Status |
|---|---|
| Key disimpan di mana | `.env` di HP lu, izin file `600` |
| Key masuk riwayat shell? | tidak — `npm run setup` pakai input tersembunyi |
| Key ter-commit ke git? | tidak — `.gitignore` melindunginya |
| Key bisa dibuka lewat web? | tidak — `/.env` dibalas **404** oleh server |
| Key dikirim ke pihak ketiga? | tidak — hanya ke `api.experientiallabs.ai` |

**Jangan** pernah:
- menaruh key di `ALMAR_IQ_Secure.html` atau JS browser
- mengirim key lewat chat, screenshot, atau grup
- menjalankan `HOST=0.0.0.0` di Wi-Fi publik

Kalau key sudah pernah tampil di tempat lain: hapus di dashboard, buat baru,
lalu `npm run setup` lagi.

---

## 10. Update ke versi terbaru

Kalau dulu pakai `git clone`:

```bash
cd ~/Almar-IQ-
git pull
cd almar-iq && npm install
```

Kalau dulu pakai cara unduh (tanpa git), jalankan installer ulang:

```bash
bash ~/install-termux.sh
```

`.env` lu tidak akan tersentuh — installer hanya menambah key kalau belum ada.
