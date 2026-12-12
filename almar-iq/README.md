# ALMAR IQ — Verified AI

Asisten AI dengan **110 slot model gratis** (11 posisi × 10 model). Kalau satu model gagal,
limit, atau kosong, server otomatis turun ke slot berikutnya — pengguna tidak melihat error.

```
npm install
npm start            →  http://localhost:3000   (langsung membuka UI Lumina Nexus)
node check-keys.js   →  cek key mana yang hidup
```

---

## 1. Soal API key: 2 provider sudah jalan TANPA key

| Provider | Key perlu? | Limit |
|---|---|---|
| **Kilo Code** | ❌ tidak perlu | 200 permintaan/jam per IP |
| **OVHcloud** | ❌ tidak perlu | 2 permintaan/menit per IP |
| **Experiential Labs** | 🔑 `EXPERIENTIAL_API_KEY` | 1.200+ model, 1 key · free 1 juta token/hari |
| 10 provider lainnya | ✅ perlu (gratis) | lihat daftar di bawah |

Server **sudah berfungsi penuh** dengan dua provider itu. Key hanya menambah kualitas dan kuota.

### 🌐 Experiential Labs — satu key untuk semua

Kalau tidak mau daftar 12 provider satu-satu, cukup satu key:

1. Buka https://platform.experientiallabs.ai/access → daftar (bisa Google/GitHub)
2. Buat key di https://platform.experientiallabs.ai/settings/api-keys
3. Key-nya berawalan **`xpl_`** dan **cuma ditampilkan sekali** — langsung salin
4. Tempel di `.env`:

```bash
EXPERIENTIAL_API_KEY=xpl_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

- Base URL: `https://api.experientiallabs.ai/v1` (OpenAI-compatible)
- Alias yang juga diterima: `EXPLABS_API_KEY`
- Free tier: 10 req/menit · 250K token/menit · 1 juta token/hari (reset 00:00 UTC)
- Model gratis core: `deepseek-v4.1-flash`, `gpt-6-luna`, `clef`
- Cek key-nya: `node check-keys.js` (baris paling atas)

> Key hanya hidup di `.env` sisi server. Jangan pernah tempel di HTML, JavaScript frontend,
> atau `localStorage` — semua key di luar `.env` bocor ke siapa pun yang membuka halaman.

> Key tidak bisa diberikan oleh siapa pun kecuali kamu daftar sendiri — key terikat akun, email, dan
> kuota pribadimu. "Key gratis" dari internet hampir pasti key curian yang akan mati atau merugikan akunmu.

### Urutan pendaftaran (paling berdampak dulu)

| # | Provider | Link | Dapat apa | Env |
|---|---|---|---|---|
| 0 | **Experiential Labs** | `platform.experientiallabs.ai/access` | 1.200+ model / 1 key · 1 juta token/hari | `EXPERIENTIAL_API_KEY` |
| 1 | Google Gemini | `aistudio.google.com/app/apikey` | 1.500/hari + 17 slot vision | `GEMINI_API_KEY` |
| 2 | NVIDIA NIM | `build.nvidia.com` | 10.000/hari | `NVIDIA_API_KEY` |
| 3 | Groq | `console.groq.com/keys` | 1.000/hari, <1 detik | `GROQ_API_KEY` |
| 4 | Z AI (GLM) | `z.ai/manage-apikey/apikey-list` | gratis permanen, tanpa kartu | `ZAI_API_KEY` |
| 5 | Mistral AI | `console.mistral.ai/api-keys` | $10 kredit/bulan | `MISTRAL_API_KEY` |
| 6 | Ollama Cloud | `ollama.com/settings/keys` | model terkuat (kimi-k3, deepseek-v4-pro) | `OLLAMA_API_KEY` |
| 7 | OpenRouter | `openrouter.ai/keys` | 50/hari × 17 model | `OPENROUTER_API_KEY` |
| 8 | SiliconFlow · ModelScope | — | ⚠️ wajib verifikasi identitas | `SILICONFLOW_API_KEY` · `MODELSCOPE_API_KEY` |
| 9 | Cloudflare | `dash.cloudflare.com` | 10.000 neuron/hari — butuh **Token + Account ID** | `CLOUDFLARE_API_TOKEN` · `CLOUDFLARE_ACCOUNT_ID` |
| 10 | Aion · Hugging Face | — | 20.000 token/hari · kredit $0,10/bulan | `AION_API_KEY` · `HF_TOKEN` |
| — | Cohere | `dashboard.cohere.com` | ⚠️ **NON-KOMERSIAL** | `COHERE_API_KEY` |

### Cara isi

```bash
cp .env.example .env     # buka .env, tempel key di baris yang cocok
node check-keys.js       # ✅ hidup · ❌ key salah · ⏭️ belum diisi · ⚠️ limit sesaat
npm start
```

```
  Kilo Code                 ✅    0.6s  siap
  OVHcloud                  ⚠️    0.6s  limit sesaat (429) · key VALID
  Google Gemini             ❌    0.3s  ditolak (400) — biasanya key salah
  NVIDIA NIM                ⏭️          belum diisi di .env
```

---

## 2. Sambungan ke frontend (`ALMAR_IQ_Secure.html`)

UI Lumina Nexus mengirim permintaan seperti ini:

```js
fetch('/api/chat', { method:'POST', body: JSON.stringify({ mode, detail, think, messages }) })
// lalu membaca: data.answer
```

Server ini sudah **kompatibel tanpa mengubah HTML-mu**:

| Kiriman frontend | Diterjemahkan server jadi |
|---|---|
| `mode: "coding"` | rantai **💻 Tangan · koding** |
| `mode: "general"` | rantai **🎖️ Kapten · serba bisa** |
| `think: true` + mode general | rantai **🧠 Otak · penalaran berat** |
| `detail: true` | instruksi lebih mendalam + jatah token naik ke 4.000 |
| `think: true` | instruksi penalaran bertahap (periksa ulang angka & langkah) |

Respons: `{ answer, verified, source, meta: { position, slot, model, provider, latencyMs, attempts } }`
— `meta` bisa dipakai untuk menampilkan model mana yang melayani jawaban.

Catatan: kalau semua jalur sedang penuh, server menjawab **HTTP 503** dengan pesan jelas
(`"Semua jalur gratis sedang penuh/limit. Coba lagi dalam ~25 detik, atau isi API key..."`).
Saat ini HTML menampilkan pesan generiknya sendiri ("AI sedang tidak tersedia") — kalau mau pesan
asli dari server ikut tampil, ubah satu baris di `catch`-nya menjadi `renderMessage('assistant', err.message)`.

**Kenapa kamu melihat "hubungkan API key milikmu sendiri"?** Itu jawaban demo bawaan HTML
(fungsi `demoAnswer`) yang muncul kalau `/api/chat` gagal — bukan dari server. Setelah server ini
jalan, pesan itu tidak akan muncul lagi.

### Halaman utama

Server menyajikan `ALMAR_IQ_Secure.html` di `/` (dan `/chat`) kalau file itu ada — jadi
`npm start` → `localhost:3000` langsung membuka Lumina Nexus, bukan daftar file.

---

## 3. Keamanan

1. **Jangan pernah** taruh key di HTML, JavaScript frontend, `localStorage`, atau repo publik. Key hanya hidup di `.env` sisi server.
2. `.gitignore` sudah disiapkan: `.env`, `node_modules/`, `*.pem`, `*.zip`.
3. `/.env`, `/package.json`, `/server.js`, `/node_modules/*` **diblokir** (uji: `curl localhost:3000/.env` → **404**). Ini celah yang ada di `express.static(".")` versi lama dan sudah ditutup.
4. Kalau sebuah key pernah tampil di chat, screenshot, atau repo — anggap bocor: **hapus lalu buat ulang** di dashboard provider.

---

## 4. Perilaku rantai

1. Pilih posisi: dari `mode` frontend → atau `position` eksplisit → atau deteksi otomatis dari isi pesan.
2. Coba slot 1 → gagal/limit/kosong → slot 2 → … → slot 10 (`openrouter/free`) → model ekor.
3. `401/403` → didiamkan 10 menit · `429` → 25 detik (tanpa key) / 60 detik (ber-key) · timeout → 20 detik · `400/404` → 5 menit.
4. `429` dicoba ulang sekali dengan jeda pendek sebelum menyerah.
5. Ada anggaran waktu total 24 detik (27 detik saat mode Detail) — lebih pendek dari `AbortController` 30 detik di frontend, supaya pengguna tidak kena "permintaan terlalu lama".
6. Batas IP nyata: tanpa key, pemakaian berat akan kena 429 dari Kilo/OVH. Satu key Gemini gratis sudah menghilangkan hampir semua kejadian ini.

**Endpoint:** `GET /api/health` · `GET /api/lineup` · `POST /api/chat` · `POST /api/calculate`

---

## 5. Commit ke repo GitHub

Repo saat ini hanya berisi `ALMAR_IQ_Verified_AI.zip` (1,7 MB). Lebih baik commit file aslinya — GitHub
tidak bisa menampilkan diff dari zip, dan setiap perubahan berarti mengunggah ulang file besar.

```bash
# 1. ekstrak isi zip ke folder repo
unzip ALMAR_IQ_Verified_AI.zip -d .

# 2. salin file baru dari hasil kerja ini
cp /path/ke/server.js /path/ke/check-keys.js /path/ke/.env.example /path/ke/.gitignore /path/ke/README.md .

# 3. jangan commit zip-nya lagi (file sudah ada isinya)
git rm --cached ALMAR_IQ_Verified_AI.zip
rm ALMAR_IQ_Verified_AI.zip

# 4. commit & push
git add .
git commit -m "feat: 110 slot model gratis, cek key otomatis, hardening .env, sambung ke ALMAR_IQ_Secure.html"
git push
```

**Tips ukuran:** `ALMAR_IQ_Secure.html` = 2,2 MB, tapi 2,1 MB-nya adalah **2 gambar base64**
(`welcome-core` dan satu gambar webp). Kalau dipisah jadi file gambar sendiri, HTML-nya turun ke
~40 KB dan repo jadi jauh lebih ringan.
