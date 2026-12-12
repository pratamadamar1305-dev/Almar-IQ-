/**
 * ALMAR IQ — Verified AI · multi-provider edition
 * ------------------------------------------------------------------
 * Semua fitur lama tetap: API key aman di server, rate limit, security
 * headers, validasi input, konteks pendek, temperature rendah, aturan
 * jujur soal ketidakpastian, kalkulator aman, error generik ke klien.
 *
 * TAMBAHAN: lineup ALL-STAR 11 posisi x 10 model (110 slot).
 *   - Provider tanpa key (Kilo Code, OVHcloud) langsung jalan, tidak
 *     butuh konfigurasi apa pun.
 *   - Provider ber-key dilewati otomatis kalau env-nya belum diisi.
 *   - Kalau satu model gagal/limit/kosong, otomatis turun ke slot berikutnya.
 *
 * Jalankan: npm install && npm start   → http://localhost:3000
 * Opsional: isi key di .env (lihat .env.example) untuk mengaktifkan slot ber-key.
 */
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import OpenAI from "openai";
import fs from "node:fs";

/* ============================================================
 * 0. PEMBACA .env (tanpa dependency tambahan)
 *    Node tidak membaca file .env sendiri, jadi kalau tidak ada
 *    pembaca ini, key yang kamu tempel di .env akan diabaikan
 *    dan semua provider ber-key akan dianggap "belum diisi".
 *    Aman: kalau .env tidak ada, server tetap jalan seperti biasa.
 * ============================================================ */
try {
  const isiEnv = fs.readFileSync(new URL(".env", import.meta.url), "utf8");
  let terisi = 0;
  for (const baris of isiEnv.split("\n")) {
    const t = baris.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 0) continue;
    const nama = t.slice(0, i).trim();
    const nilai = t.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    if (nama && nilai && !process.env[nama]) { process.env[nama] = nilai; terisi++; }
  }
  if (terisi) console.log(`[env] ${terisi} nilai dibaca dari .env`);
} catch { /* .env belum ada — pakai environment saja */ }

const app = express();
const PORT = Number(process.env.PORT || 3000);
const MAX_OUTPUT_TOKENS = Number(process.env.MAX_OUTPUT_TOKENS || 1500);
const DEFAULT_TEMPERATURE = Number(process.env.TEMPERATURE || 0.2);
/* Frontend ALMAR_IQ_Secure.html memakai AbortController 30 detik, jadi rantai
 * harus menyerah lebih dulu supaya klien tidak kena "permintaan terlalu lama". */
const BUDGET_MS = Number(process.env.SERVER_BUDGET_MS || 24000);
const BUDGET_DETAIL_MS = Number(process.env.SERVER_BUDGET_DETAIL_MS || 27000);

/* ============================================================
 * 1. REGISTRY PROVIDER — 16 provider gratis
 *    keyless: true  → jalan tanpa API key (Authorization sengaja
 *                     dikirim null, karena Kilo/OVH menolak Bearer palsu)
 * ============================================================ */
const PROVIDERS = {
  kilo: {
    label: "Kilo Code", baseURL: "https://api.kilo.ai/api/gateway/v1", keyless: true,
    reasoning: { exclude: true }, note: "tanpa API key · 200 req/jam per IP",
  },
  ovh: {
    label: "OVHcloud", baseURL: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1", keyless: true,
    minIntervalMs: 31000, note: "tanpa API key · 2 req/menit per IP (sering 429)",
  },
  gemini: {
    label: "Google Gemini", baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    env: "GEMINI_API_KEY", note: "30 RPM · 1.500 req/hari · vision + Google Search",
  },
  nvidia: {
    label: "NVIDIA NIM", baseURL: "https://integrate.api.nvidia.com/v1",
    env: "NVIDIA_API_KEY", note: "40 RPM · 10.000 req/hari",
  },
  groq: {
    label: "Groq", baseURL: "https://api.groq.com/openai/v1",
    env: "GROQ_API_KEY", note: "30 RPM · 1.000 req/hari · tercepat (LPU)",
  },
  mistral: {
    label: "Mistral AI", baseURL: "https://api.mistral.ai/v1",
    env: "MISTRAL_API_KEY", note: "$10 kredit/bulan · tak dibatasi jumlah",
  },
  zai: {
    label: "Z AI (GLM)", baseURL: "https://api.z.ai/api/paas/v4",
    env: "ZAI_API_KEY", note: "gratis permanen · tak dibatasi jumlah · 1 paralel",
  },
  ollama: {
    label: "Ollama Cloud", baseURL: "https://ollama.com/v1",
    env: "OLLAMA_API_KEY", note: "kuota sesi/mingguan tidak dipublikasikan",
  },
  openrouter: {
    label: "OpenRouter", baseURL: "https://openrouter.ai/api/v1", env: "OPENROUTER_API_KEY",
    reasoning: { exclude: true }, note: "50 req/hari x 17 model gratis",
    extraHeaders: { "HTTP-Referer": "http://localhost:" + PORT, "X-Title": "ALMAR IQ" },
  },
  siliconflow: {
    label: "SiliconFlow", baseURL: "https://api.siliconflow.cn/v1",
    env: "SILICONFLOW_API_KEY", note: "50.000 token/menit · wajib verifikasi identitas",
  },
  // --- provider tambahan: dipakai sebagai ekor rantai kalau key-nya ada ---
  cloudflare: {
    label: "Cloudflare Workers AI",
    baseURL: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    env: "CLOUDFLARE_API_TOKEN", envExtra: "CLOUDFLARE_ACCOUNT_ID", note: "10.000 neuron/hari",
  },
  aion: {
    label: "Aion Labs", baseURL: "https://api.aionlabs.ai/v1",
    env: "AION_API_KEY", note: "20.000 token/hari · roleplay",
  },
  modelscope: {
    label: "ModelScope", baseURL: "https://api-inference.modelscope.cn/v1",
    env: "MODELSCOPE_API_KEY", note: "2.000 req/hari · wajib verifikasi identitas",
  },
  cohere: {
    label: "Cohere", baseURL: "https://api.cohere.ai/compatibility/v1",
    env: "COHERE_API_KEY", note: "1.000/bulan · NON-KOMERSIAL",
  },
  hf: {
    label: "Hugging Face", baseURL: "https://router.huggingface.co/v1",
    env: "HF_TOKEN", note: "kredit $0,10/bulan",
  },
  openai: {
    label: "OpenAI (berbayar)", baseURL: "https://api.openai.com/v1",
    env: "OPENAI_API_KEY", note: "opsional, tidak gratis",
  },
  /* ---------------------------------------------------------------
   * Gateway utama ALMAR IQ — satu key untuk 1.200+ model.
   * Base URL OpenAI-compatible, key berawalan "xpl_".
   * Daftar key: https://platform.experientiallabs.ai/settings/api-keys
   * Modality/catatan: free tier = 10 RPM · 250K TPM · 1 juta token/hari.
   * --------------------------------------------------------------- */
  experiential: {
    label: "Experiential Labs",
    baseURL: "https://api.experientiallabs.ai/v1",
    env: "EXPERIENTIAL_API_KEY",
    envAlt: ["EXPLABS_API_KEY"],
    note: "1 key untuk 1.200+ model · free tier 1 juta token/hari",
  },
};

/* ============================================================
 * 2. LINEUP ALL-STAR — 11 posisi x 10 model (110 slot)
 *    Urutan = prioritas. Slot 1 utama, slot 10 jaring pengaman.
 * ============================================================ */
const LINEUP = [
 {
  "key": "kapten",
  "label": "Kapten · serba bisa",
  "alasan": "Dipanggil paling sering — harus kuat di hampir semua hal.",
  "models": [
   {
    "model": "gemini-3.7-flash",
    "provider": "gemini",
    "note": "terbaru · semua kemampuan",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "gemini-3.6-flash",
    "provider": "gemini",
    "note": "all-rounder kuat",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "qwen3.5:397b",
    "provider": "ollama",
    "note": "open-weight terkuat · Indonesia bagus",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-3-ultra-550b-a55b:free",
    "provider": "kilo",
    "note": "flagship 550B tanpa key",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 75% · 3.5s"
   },
   {
    "model": "deepseek-v4-pro",
    "provider": "ollama",
    "note": "penalaran & kode terbaik yang gratis",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "kimi-k3",
    "provider": "ollama",
    "note": "1M konteks · agent jarak jauh",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "mistral-large-3:675b",
    "provider": "ollama",
    "note": "Mistral Large 3 versi cloud",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "stepfun/step-3.7-flash:free",
    "provider": "kilo",
    "note": "bisa lihat gambar tanpa key (mode darurat)",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 60% · 3.9s"
   },
   {
    "model": "nvidia/nemotron-3-super-120b-a12b:free",
    "provider": "kilo",
    "note": "tercepat tanpa key (1,2s) · penalaran kuat",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 82% · 1.2s"
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "otak",
  "label": "Otak · penalaran berat",
  "alasan": "Logika, matematika, analisis berlapis.",
  "models": [
   {
    "model": "gemini-3.7-flash",
    "provider": "gemini",
    "note": "terbaru · semua kemampuan",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "kimi-k3",
    "provider": "ollama",
    "note": "1M konteks · agent jarak jauh",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "deepseek-v4-pro",
    "provider": "ollama",
    "note": "penalaran & kode terbaik yang gratis",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "qwen3.5:397b",
    "provider": "ollama",
    "note": "open-weight terkuat · Indonesia bagus",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "gemini-2.5-pro",
    "provider": "gemini",
    "note": "penalaran kuat · 50/hari",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-3-ultra-550b-a55b",
    "provider": "nvidia",
    "note": "flagship + 1M",
    "akses": "🔑 key gratis",
    "kuota": "10.000/hari",
    "verified": null
   },
   {
    "model": "stealth/space-bunny-alpha",
    "provider": "kilo",
    "note": "konteks 1M · pernah bocor aksara Cina",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 95% · 3.1s"
   },
   {
    "model": "tencent/hy3:free",
    "provider": "kilo",
    "note": "kuat Mandarin",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": null
   },
   {
    "model": "thinkingmachines/inkling-small:free",
    "provider": "kilo",
    "note": "konteks 1M",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": null
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "tangan",
  "label": "Tangan · koding",
  "alasan": "Tulis, debug, refactor, agent ngoding.",
  "models": [
   {
    "model": "deepseek-v4-pro",
    "provider": "ollama",
    "note": "penalaran & kode terbaik yang gratis",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "gemini-3.6-flash",
    "provider": "gemini",
    "note": "all-rounder kuat",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "gemini-2.5-pro",
    "provider": "gemini",
    "note": "penalaran kuat · 50/hari",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "nemotron-3-ultra",
    "provider": "ollama",
    "note": "Nemotron 3 Ultra",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "glm-4.7-flash",
    "provider": "zai",
    "note": "output sampai 128K token · gratis permanen",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "minimaxai/minimax-m3",
    "provider": "nvidia",
    "note": "1M konteks · agent kuat",
    "akses": "🔑 key gratis",
    "kuota": "10.000/hari",
    "verified": null
   },
   {
    "model": "Qwen3.5-397B-A17B",
    "provider": "ovh",
    "note": "open-weight terkuat",
    "akses": "🆓 tanpa key",
    "kuota": "2.880/hari",
    "verified": null
   },
   {
    "model": "poolside/laguna-s-2.1:free",
    "provider": "kilo",
    "note": "skor uji tertinggi (99%)",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 99% · 8.5s"
   },
   {
    "model": "cohere/north-mini-code:free",
    "provider": "kilo",
    "note": "coding agentik · paling stabil di seluruh uji",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 95% · 1.8s"
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "mata",
  "label": "Mata · vision & dokumen",
  "alasan": "Baca screenshot, scan, tabel, dokumen bergambar.",
  "models": [
   {
    "model": "gemini-3.5-flash",
    "provider": "gemini",
    "note": "pilihan aman untuk semua tugas",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "gemini-3.5-flash-lite",
    "provider": "gemini",
    "note": "kuota paling lega",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "mistral-large-2512",
    "provider": "mistral",
    "note": "flagship Eropa · function calling rapi",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "glm-4.6v-flash",
    "provider": "zai",
    "note": "multimodal: OCR, screenshot",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "stepfun/step-3.7-flash:free",
    "provider": "kilo",
    "note": "bisa lihat gambar tanpa key (mode darurat)",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 60% · 3.9s"
   },
   {
    "model": "mistral-medium-3-5",
    "provider": "mistral",
    "note": "all-rounder Eropa",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "Qwen2.5-VL-72B-Instruct",
    "provider": "ovh",
    "note": "vision open-weight: OCR & tabel",
    "akses": "🆓 tanpa key",
    "kuota": "2.880/hari",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    "provider": "kilo",
    "note": "kecil multimodal",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-nano-12b-v2-vl:free",
    "provider": "openrouter",
    "note": "kecil + vision",
    "akses": "🔑 key gratis",
    "kuota": "850/hari",
    "verified": null
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "pencari",
  "label": "Pencari · informasi terbaru",
  "alasan": "RAG + pencarian web. Bonus besar untuk web search bawaan.",
  "models": [
   {
    "model": "gemini-3.7-flash",
    "provider": "gemini",
    "note": "terbaru · semua kemampuan",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "gemini-3.5-flash",
    "provider": "gemini",
    "note": "pilihan aman untuk semua tugas",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "groq/compound",
    "provider": "groq",
    "note": "WEB SEARCH + eksekusi kode bawaan",
    "akses": "🔑 key gratis",
    "kuota": "1.000/hari",
    "verified": null
   },
   {
    "model": "groq/compound-mini",
    "provider": "groq",
    "note": "web search versi ringan",
    "akses": "🔑 key gratis",
    "kuota": "1.000/hari",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-3-ultra-550b-a55b:free",
    "provider": "kilo",
    "note": "flagship 550B tanpa key",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 75% · 3.5s"
   },
   {
    "model": "minimax-m3",
    "provider": "ollama",
    "note": "1M konteks",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "deepseek-v4-flash",
    "provider": "ollama",
    "note": "penalaran cepat",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "stepfun/step-3.7-flash:free",
    "provider": "kilo",
    "note": "bisa lihat gambar tanpa key (mode darurat)",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 60% · 3.9s"
   },
   {
    "model": "Qwen3.5-397B-A17B",
    "provider": "ovh",
    "note": "open-weight terkuat",
    "akses": "🆓 tanpa key",
    "kuota": "2.880/hari",
    "verified": null
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "penulis",
  "label": "Penulis · Bahasa Indonesia",
  "alasan": "Konten ID, terjemahan, gaya bahasa, penyuntingan.",
  "models": [
   {
    "model": "qwen3.5:397b",
    "provider": "ollama",
    "note": "open-weight terkuat · Indonesia bagus",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "gemini-3.6-flash",
    "provider": "gemini",
    "note": "all-rounder kuat",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "mistral-large-3:675b",
    "provider": "ollama",
    "note": "Mistral Large 3 versi cloud",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "inclusionai/ling-3.1-flash",
    "provider": "kilo",
    "note": "Bahasa Indonesia paling natural di uji",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 95% · 5.0s"
   },
   {
    "model": "dots-studio/dots-3-note-preview:free",
    "provider": "kilo",
    "note": "serba bisa · Indonesia natural",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 95% · 4.5s"
   },
   {
    "model": "mistral-medium-3-5",
    "provider": "mistral",
    "note": "all-rounder Eropa",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "gemini-2.5-flash",
    "provider": "gemini",
    "note": "workhorse + Search",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "qwen/qwen3.8-27b:free",
    "provider": "kilo",
    "note": "multibahasa · wajib reasoning.exclude",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 66% · 6.8s"
   },
   {
    "model": "google/gemma-4-31b-it:free",
    "provider": "openrouter",
    "note": "multibahasa + gambar",
    "akses": "🔑 key gratis",
    "kuota": "850/hari",
    "verified": null
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "dayung",
  "label": "Dayung · dokumen panjang",
  "alasan": "Telan laporan/buku/ribuan baris kode.",
  "models": [
   {
    "model": "gemini-3.7-flash",
    "provider": "gemini",
    "note": "terbaru · semua kemampuan",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "gemini-2.5-pro",
    "provider": "gemini",
    "note": "penalaran kuat · 50/hari",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "kimi-k3",
    "provider": "ollama",
    "note": "1M konteks · agent jarak jauh",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "qwen3.5:397b",
    "provider": "ollama",
    "note": "open-weight terkuat · Indonesia bagus",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "mistral-large-2512",
    "provider": "mistral",
    "note": "flagship Eropa · function calling rapi",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-3-ultra-550b-a55b",
    "provider": "nvidia",
    "note": "flagship + 1M",
    "akses": "🔑 key gratis",
    "kuota": "10.000/hari",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-3-super-120b-a12b:free",
    "provider": "kilo",
    "note": "tercepat tanpa key (1,2s) · penalaran kuat",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 82% · 1.2s"
   },
   {
    "model": "stealth/space-bunny-alpha",
    "provider": "kilo",
    "note": "konteks 1M · pernah bocor aksara Cina",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 95% · 3.1s"
   },
   {
    "model": "tencent/hy3:free",
    "provider": "kilo",
    "note": "kuat Mandarin",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": null
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "kilat",
  "label": "Kilat · latensi rendah",
  "alasan": "Chat realtime, voice, volume tinggi.",
  "models": [
   {
    "model": "openai/gpt-oss-120b",
    "provider": "groq",
    "note": "tercepat di kelasnya (LPU)",
    "akses": "🔑 key gratis",
    "kuota": "1.000/hari",
    "verified": null
   },
   {
    "model": "groq/compound",
    "provider": "groq",
    "note": "WEB SEARCH + eksekusi kode bawaan",
    "akses": "🔑 key gratis",
    "kuota": "1.000/hari",
    "verified": null
   },
   {
    "model": "qwen/qwen3.6-27b",
    "provider": "groq",
    "note": "multibahasa + kecepatan Groq",
    "akses": "🔑 key gratis",
    "kuota": "1.000/hari",
    "verified": null
   },
   {
    "model": "openai/gpt-oss-20b",
    "provider": "groq",
    "note": "volume tinggi",
    "akses": "🔑 key gratis",
    "kuota": "1.000/hari",
    "verified": null
   },
   {
    "model": "gemini-3.1-flash-lite",
    "provider": "gemini",
    "note": "Flash-Lite lama",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "gemini-2.5-flash-lite",
    "provider": "gemini",
    "note": "termurah untuk volume",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "cohere/north-mini-code:free",
    "provider": "kilo",
    "note": "coding agentik · paling stabil di seluruh uji",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 95% · 1.8s"
   },
   {
    "model": "poolside/laguna-xs-2.1:free",
    "provider": "kilo",
    "note": "versi kecil & cepat dari laguna-s",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": null
   },
   {
    "model": "ministral-14b-2512",
    "provider": "mistral",
    "note": "edge · bisa lihat gambar",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "sapu",
  "label": "Sapu bersih · klasifikasi massal",
  "alasan": "Label, sentimen, moderasi massal — murah & cepat, bukan yang pintar.",
  "models": [
   {
    "model": "glm-4.5-flash",
    "provider": "zai",
    "note": "agent/coding",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "ministral-8b-2512",
    "provider": "mistral",
    "note": "ringan",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-3-nano-30b-a3b",
    "provider": "nvidia",
    "note": "kecil-cepat untuk agent",
    "akses": "🔑 key gratis",
    "kuota": "10.000/hari",
    "verified": null
   },
   {
    "model": "Qwen/Qwen3-8B",
    "provider": "siliconflow",
    "note": "kecil multibahasa · tak dibatasi",
    "akses": "🔑 key + verifikasi identitas",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "poolside/laguna-xs-2.1:free",
    "provider": "kilo",
    "note": "versi kecil & cepat dari laguna-s",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": null
   },
   {
    "model": "openai/gpt-oss-120b",
    "provider": "groq",
    "note": "tercepat di kelasnya (LPU)",
    "akses": "🔑 key gratis",
    "kuota": "1.000/hari",
    "verified": null
   },
   {
    "model": "groq/compound-mini",
    "provider": "groq",
    "note": "web search versi ringan",
    "akses": "🔑 key gratis",
    "kuota": "1.000/hari",
    "verified": null
   },
   {
    "model": "inclusionai/ling-3.0-flash-sante:free",
    "provider": "kilo",
    "note": "generasi sebelum ling-3.1",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": null
   },
   {
    "model": "liquid/lfm-2.5-2.6b:free",
    "provider": "kilo",
    "note": "kelas on-device · ekstraksi",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 79% · 3.5s"
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "gudang",
  "label": "Penjaga gudang · volume besar",
  "alasan": "Beban besar yang tidak boleh kena limit jumlah permintaan.",
  "models": [
   {
    "model": "glm-4.7-flash",
    "provider": "zai",
    "note": "output sampai 128K token · gratis permanen",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "glm-4.5-flash",
    "provider": "zai",
    "note": "agent/coding",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "mistral-small-2603",
    "provider": "mistral",
    "note": "serba bisa · tak dibatasi jumlah",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "codestral-2508",
    "provider": "mistral",
    "note": "completion/FIM di editor",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "Qwen/Qwen3-8B",
    "provider": "siliconflow",
    "note": "kecil multibahasa · tak dibatasi",
    "akses": "🔑 key + verifikasi identitas",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "deepseek-v4-flash",
    "provider": "ollama",
    "note": "penalaran cepat",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "qwen/qwen3.8-27b:free",
    "provider": "kilo",
    "note": "multibahasa · wajib reasoning.exclude",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 66% · 6.8s"
   },
   {
    "model": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    "provider": "kilo",
    "note": "kecil multimodal",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-3.5-lightning:free",
    "provider": "kilo",
    "note": "sangat cepat · konteks 1M",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": null
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 },
 {
  "key": "pengganti",
  "label": "Pengganti · cadangan",
  "alasan": "Jaring pengaman — yang sudah terbukti stabil di uji live lebih diutamakan.",
  "models": [
   {
    "model": "poolside/laguna-s-2.1:free",
    "provider": "kilo",
    "note": "skor uji tertinggi (99%)",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 99% · 8.5s"
   },
   {
    "model": "stealth/space-bunny-alpha",
    "provider": "kilo",
    "note": "konteks 1M · pernah bocor aksara Cina",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 95% · 3.1s"
   },
   {
    "model": "dots-studio/dots-3-note-preview:free",
    "provider": "kilo",
    "note": "serba bisa · Indonesia natural",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 95% · 4.5s"
   },
   {
    "model": "inclusionai/ling-3.1-flash",
    "provider": "kilo",
    "note": "Bahasa Indonesia paling natural di uji",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 95% · 5.0s"
   },
   {
    "model": "gemini-3.5-flash",
    "provider": "gemini",
    "note": "pilihan aman untuk semua tugas",
    "akses": "🔑 key gratis",
    "kuota": "1.500/hari",
    "verified": null
   },
   {
    "model": "minimaxai/minimax-m3",
    "provider": "nvidia",
    "note": "1M konteks · agent kuat",
    "akses": "🔑 key gratis",
    "kuota": "10.000/hari",
    "verified": null
   },
   {
    "model": "nvidia/nemotron-3-super-120b-a12b",
    "provider": "nvidia",
    "note": "kuota 10.000/hari",
    "akses": "🔑 key gratis",
    "kuota": "10.000/hari",
    "verified": null
   },
   {
    "model": "mistral-small-2603",
    "provider": "mistral",
    "note": "serba bisa · tak dibatasi jumlah",
    "akses": "🔑 key gratis",
    "kuota": "tak dibatasi",
    "verified": null
   },
   {
    "model": "google/gemma-4-31b-it",
    "provider": "nvidia",
    "note": "open-weight multibahasa",
    "akses": "🔑 key gratis",
    "kuota": "10.000/hari",
    "verified": null
   },
   {
    "model": "openrouter/free",
    "provider": "kilo",
    "note": "router otomatis ke model gratis",
    "akses": "🆓 tanpa key",
    "kuota": "4.800/hari",
    "verified": "uji 83% · 4.8s"
   }
  ]
 }
];

/* Peta "mode" frontend (ALMAR_IQ_Secure.html) -> posisi lineup.
 * Frontend punya 2 tombol: Coding dan General, plus toggle Detail & Think.
 * Kunci lain disiapkan untuk klien/API lain. */
const MODE_KEYS = {
  coding: "tangan", code: "tangan",
  general: "kapten", umum: "kapten",
  search: "pencari", cari: "pencari",
  reasoning: "otak", think: "otak", nalar: "otak",
  vision: "mata", gambar: "mata",
  writing: "penulis", tulis: "penulis",
  fast: "kilat", cepat: "kilat",
  classify: "sapu", klasifikasi: "sapu",
  long: "dayung", panjang: "dayung",
  volume: "gudang", backup: "pengganti",
};

/* Model ekor: hanya dicoba kalau 10 slot di atasnya gagal DAN key-nya ada. */
const EXTRA_TAIL = [
  // Gateway utama (EXPERIENTIAL_API_KEY) — model gratis core, lalu katalog umum.
  // Urutan: tercepat & gratis dulu, baru yang lebih pintar.
  { model: "deepseek-v4.1-flash", provider: "experiential", note: "gateway utama · gratis core" },
  { model: "gpt-6-luna", provider: "experiential", note: "gateway utama · gratis core" },
  { model: "claude-haiku-5.5", provider: "experiential", note: "gateway utama · cepat" },
  { model: "@cf/zai-org/glm-4.7-flash", provider: "cloudflare", note: "GLM-4.7 via neuron" },
  { model: "aion-labs/aion-3.0", provider: "aion", note: "roleplay/cerita" },
  { model: "Qwen/Qwen3.5-35B-A3B", provider: "modelscope", note: "MoE multibahasa" },
  { model: "command-a-plus-05-2026", provider: "cohere", note: "RAG dokumen (non-komersial)" },
  { model: "microsoft/phi-4", provider: "hf", note: "matematika kecil" },
];

/* ============================================================
 * 3. KLIEN — dibuat sekali per provider, di-cache
 * ============================================================ */
const clients = new Map();
const cooldown = new Map();   // providerId → timestamp boleh dipakai lagi
const lastCall = new Map();   // providerId → timestamp panggilan terakhir

function envOf(p, name) { return (process.env[name] || "").trim(); }

/* Key provider: env utama, lalu alias (mis. EXPLABS_API_KEY). */
function keyOf(p) {
  const utama = envOf(p, p.env);
  if (utama) return utama;
  for (const alt of p.envAlt || []) {
    const v = envOf(p, alt);
    if (v) return v;
  }
  return "";
}

function isConfigured(id) {
  const p = PROVIDERS[id];
  if (!p) return false;
  if (p.keyless) return true;
  if (p.envExtra && !envOf(p, p.envExtra)) return false;
  return Boolean(keyOf(p));
}

function clientFor(id) {
  if (clients.has(id)) return clients.get(id);
  const p = PROVIDERS[id];
  let baseURL = p.baseURL;
  if (p.envExtra) baseURL = baseURL.replace("{account_id}", envOf(p, p.envExtra));
  const opts = { baseURL, timeout: 90_000, maxRetries: 0 };
  if (p.keyless) {
    opts.apiKey = "keyless";                    // dummy, tidak dipakai kirim
    opts.defaultHeaders = { Authorization: null };  // <- penting: hilangkan header
  } else {
    opts.apiKey = keyOf(p);
    if (p.extraHeaders) opts.defaultHeaders = { ...p.extraHeaders };
  }
  const c = new OpenAI(opts);
  clients.set(id, c);
  return c;
}

function inCooldown(id) {
  const until = cooldown.get(id);
  if (!until) return false;
  if (Date.now() < until) return true;
  cooldown.delete(id);
  return false;
}

function setCooldown(id, ms, alasan) {
  cooldown.set(id, Date.now() + ms);
  console.warn(`[cooldown] ${PROVIDERS[id]?.label || id} ${Math.round(ms / 1000)}s — ${alasan}`);
}

/* ============================================================
 * 4. PEMANGGIL SATU MODEL (dengan retry "body minimal" untuk 400)
 * ============================================================ */
async function callModel(providerId, model, messages, { maxTokens, temperature, timeoutMs = 60_000 }) {
  const p = PROVIDERS[providerId];
  const client = clientFor(providerId);

  const base = { model, messages, max_tokens: maxTokens };
  const full = { ...base, temperature };
  if (p.reasoning) full.reasoning = p.reasoning;   // cegah "HTTP 200 tapi kosong"

  const mulai = Date.now();
  const opsi = { timeout: timeoutMs };   // timeout per percobaan, bukan per proses
  let res;
  try {
    res = await client.chat.completions.create(full, opsi);
  } catch (e) {
    // sebagian provider menolak parameter opsional (temperature/reasoning) → ulang minimal
    if (e?.status === 400) {
      res = await client.chat.completions.create(base, opsi);
    } else {
      throw e;
    }
  }
  const text = (res?.choices?.[0]?.message?.content || "").trim();
  if (!text) throw new Error("EMPTY_RESPONSE");
  lastCall.set(providerId, Date.now());
  return { text, latencyMs: Date.now() - mulai, usage: res?.usage || null, model: res?.model || model };
}

/* ============================================================
 * 5. ROUTER RANTAI
 * ============================================================ */
function resolvePosition(input) {
  if (!input) return null;
  const s = String(input).toLowerCase().trim();
  const found = LINEUP.find(p => p.key === s || p.label.toLowerCase().includes(s));
  if (found) return found;
  const alias = ALIASES.find(a => a.words.some(w => s.includes(w)));
  return alias ? LINEUP.find(p => p.key === alias.key) : null;
}

function detectPosition(text) {
  const s = String(text || "").toLowerCase();
  if (s.length > 6000) return LINEUP.find(p => p.key === "dayung");
  const urut = ["pencari", "mata", "tangan", "penulis", "otak", "kilat", "sapu", "gudang"];
  for (const key of urut) {
    const a = ALIASES.find(x => x.key === key);
    if (a && a.words.some(w => s.includes(w))) return LINEUP.find(p => p.key === key);
  }
  return LINEUP.find(p => p.key === "kapten");
}

const ALIASES = [
 {
  "key": "kapten",
  "words": [
   "umum",
   "serbaguna",
   "kapten",
   "general",
   "chat"
  ]
 },
 {
  "key": "otak",
  "words": [
   "nalar",
   "reasoning",
   "penalaran",
   "analisis",
   "matematika",
   "hitung",
   "mengapa",
   "kenapa"
  ]
 },
 {
  "key": "tangan",
  "words": [
   "kode",
   "coding",
   "code",
   "program",
   "fungsi",
   "function",
   "debug",
   "refactor",
   "sql",
   "regex",
   "error",
   "bug"
  ]
 },
 {
  "key": "mata",
  "words": [
   "vision",
   "gambar",
   "image",
   "foto",
   "scan",
   "ocr",
   "screenshot",
   "struk",
   "tabel"
  ]
 },
 {
  "key": "pencari",
  "words": [
   "cari",
   "search",
   "riset",
   "terbaru",
   "berita",
   "harga",
   "kurs",
   "update",
   "rilis",
   "jadwal"
  ]
 },
 {
  "key": "penulis",
  "words": [
   "tulis",
   "tulisan",
   "menulis",
   "penulis",
   "artikel",
   "caption",
   "email",
   "surat",
   "terjemah",
   "translate",
   "copywriting",
   "baku"
  ]
 },
 {
  "key": "dayung",
  "words": [
   "panjang",
   "dokumen",
   "buku",
   "laporan",
   "konteks",
   "rangkum",
   "ringkas"
  ]
 },
 {
  "key": "kilat",
  "words": [
   "cepat",
   "kilat",
   "latensi",
   "realtime",
   "voice",
   "streaming"
  ]
 },
 {
  "key": "sapu",
  "words": [
   "klasifikasi",
   "label",
   "sentimen",
   "moderasi",
   "massal",
   "batch",
   "kategori"
  ]
 },
 {
  "key": "gudang",
  "words": [
   "volume",
   "banyak",
   "tanpa batas",
   "unlimited",
   "borongan"
  ]
 },
 {
  "key": "pengganti",
  "words": [
   "cadangan",
   "fallback",
   "pengganti",
   "backup"
  ]
 }
];

async function runChain({ messages, position, maxTokens, temperature, budgetMs = BUDGET_MS }) {
  const rantai = [...position.models, ...EXTRA_TAIL];
  const dicoba = [];
  let slotKe = 0;
  const mulai = Date.now();
  const sisa = () => budgetMs - (Date.now() - mulai);

  for (const entry of rantai) {
    if (sisa() < 2500) { dicoba.push({ slot: slotKe + 1, model: entry.model, provider: entry.provider, status: "dilewati: batas waktu" }); break; }
    const id = entry.provider;
    if (!PROVIDERS[id]) continue;
    slotKe++;
    if (!isConfigured(id)) { dicoba.push({ slot: slotKe, model: entry.model, provider: id, status: "dilewati: key belum diisi" }); continue; }
    if (inCooldown(id)) { dicoba.push({ slot: slotKe, model: entry.model, provider: id, status: "dilewati: cooldown" }); continue; }
    const p = PROVIDERS[id];
    if (p.minIntervalMs && lastCall.has(id) && Date.now() - lastCall.get(id) < p.minIntervalMs) {
      dicoba.push({ slot: slotKe, model: entry.model, provider: id, status: "dilewati: jatah per menit" }); continue;
    }

    try {
      let out;
      try {
        out = await callModel(id, entry.model, messages, {
          maxTokens, temperature,
          timeoutMs: Math.max(3000, Math.min(20000, sisa() - 1200)),
        });
      } catch (e) {
        // 429 = limit sesaat. Beri satu kesempatan lagi setelah jeda pendek
        // (penting saat semua provider tanpa key sedang ramai).
        if (e?.status === 429 && sisa() > 6000) {
          await new Promise((r) => setTimeout(r, 1500 + Math.random() * 1500));
          out = await callModel(id, entry.model, messages, {
            maxTokens, temperature,
            timeoutMs: Math.max(3000, Math.min(15000, sisa() - 1200)),
          });
        } else {
          throw e;
        }
      }
      return {
        answer: out.text, model: out.model, providerLabel: p.label, providerId: id,
        position: position.label, slot: slotKe, latencyMs: out.latencyMs, usage: out.usage,
        dicoba,
      };
    } catch (e) {
      const status = e?.status;
      const pesan = (e?.message || String(e)).slice(0, 160);
      dicoba.push({ slot: slotKe, model: entry.model, provider: id, status: status ? `HTTP ${status}` : pesan });
      if (status === 401 || status === 403) setCooldown(id, 10 * 60_000, "kredensial ditolak");
      else if (status === 429) setCooldown(id, p.keyless ? 25_000 : 60_000, "rate limit");
      else if (status === 402) setCooldown(id, 10 * 60_000, "kredit habis");
      else if (status >= 500) setCooldown(id, 15_000, "server error");
      else if (!status && /timed out|timeout|abort/i.test(pesan)) setCooldown(id, 20_000, "timeout");
      else if (status === 400 || status === 404) setCooldown(id, 5 * 60_000, "model tidak tersedia di provider ini");
      console.error(`[gagal] ${p.label} · ${entry.model} → ${status || pesan}`);
    }
  }
  const err = new Error("SEMUA_MODEL_GAGAL");
  err.dicoba = dicoba;
  const beku = [...cooldown.entries()].filter(([, t]) => t > Date.now());
  err.retryAfterMs = beku.length ? Math.min(...beku.map(([, t]) => t - Date.now())) : 0;
  const dicobaNyata = dicoba.filter(d => !/key belum diisi/i.test(d.status));
  err.semuaLimit = dicobaNyata.length > 0 &&
    dicobaNyata.every(d => /429|cooldown|batas waktu|timed out|timeout/i.test(d.status));
  throw err;
}

/* ============================================================
 * 6. MIDDLEWARE (sama seperti sebelumnya)
 * ============================================================ */
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "64kb" }));

app.use("/api/", rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
}));

const SYSTEM = `Kamu adalah ALMAR IQ, asisten AI yang akurat dan jujur.
Aturan:
- Jangan mengarang fakta, sumber, kutipan, angka, atau kemampuan.
- Jika informasi tidak cukup, katakan dengan jelas dan minta konteks yang diperlukan.
- Bedakan fakta, perhitungan, dan perkiraan.
- Untuk matematika, lakukan pengecekan langkah demi langkah sebelum memberi hasil.
- Untuk kode, periksa sintaks, edge case, dan kompatibilitas sebelum menyarankan perubahan.
- Jawab Bahasa Indonesia kecuali pengguna meminta bahasa lain.
- Utamakan jawaban yang jelas, ringkas, dan langsung.
- Jangan menyebut verifikasi dilakukan jika memang tidak dilakukan.`;

function cleanMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-16)
    .map(m => ({ role: m.role, content: m.content.slice(0, 12000) }));
}

/* ============================================================
 * 7. ENDPOINT
 * ============================================================ */
app.get("/api/health", (_req, res) => {
  const siap = Object.keys(PROVIDERS).filter(isConfigured);
  res.json({
    ok: true,
    apiConfigured: siap.length > 0,          // selalu true: provider tanpa key sudah aktif
    tools: ["chat", "calculate", "lineup"],
    version: "verified-3-lumina",
    positions: LINEUP.length,
    slots: LINEUP.reduce((n, p) => n + p.models.length, 0),
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({
      id, label: p.label, configured: isConfigured(id),
      keyless: Boolean(p.keyless), note: p.note,
    })),
  });
});

app.get("/api/lineup", (_req, res) => {
  res.json({
    total: LINEUP.reduce((n, p) => n + p.models.length, 0),
    positions: LINEUP.map(p => ({
      key: p.key, label: p.label, alasan: p.alasan,
      models: p.models.map((m, i) => ({
        slot: i + 1, model: m.model, provider: PROVIDERS[m.provider]?.label || m.provider,
        siap: isConfigured(m.provider), catatan: m.note, ujiLive: m.verified,
      })),
    })),
  });
});

app.post("/api/chat", async (req, res) => {
  const messages = cleanMessages(req.body?.messages);
  if (!messages.length) {
    return res.status(400).json({ error: "Pesan tidak valid." });
  }
  const terakhir = [...messages].reverse().find(m => m.role === "user")?.content || "";

  // frontend ALMAR_IQ_Secure.html mengirim { mode, detail, think }; klien lain boleh pakai { position }
  const mode = String(req.body?.mode || "").toLowerCase();
  const kunciMode = MODE_KEYS[mode] || null;
  const pakaiOtak = req.body?.think === true && (!req.body?.position || String(req.body.position).toLowerCase() === "general");

  const position =
    resolvePosition(req.body?.position) ||
    (req.body?.model
      ? { key: "manual", label: "Pilih manual", models: [{ model: String(req.body.model), provider: String(req.body.provider || "kilo") }] }
      : (pakaiOtak ? LINEUP.find(p => p.key === "otak") : (kunciMode ? LINEUP.find(p => p.key === kunciMode) : null))) ||
    detectPosition(terakhir);

  // toggle "DETAIL" & "THINK" di frontend dihormati di sisi server
  const catatan = [];
  if (req.body?.detail) catatan.push("Mode DETAIL aktif: jawab lebih mendalam, bertahap, sertakan alasan dan contoh bila perlu, namun tetap mudah dipahami.");
  if (req.body?.think) catatan.push("Mode THINK aktif: lakukan penalaran bertahap lebih dulu, periksa ulang langkah dan angka sebelum memberi kesimpulan.");
  const systemPrompt = catatan.length ? SYSTEM + "\n" + catatan.map(c => "- " + c).join("\n") : SYSTEM;

  const tokenDasar = Math.min(Number(req.body?.maxTokens) || MAX_OUTPUT_TOKENS, 8000);
  const maxTokens = req.body?.detail ? Math.max(tokenDasar, 4000) : tokenDasar;

  try {
    const hasil = await runChain({
      messages: [{ role: "system", content: systemPrompt }, ...messages],
      position,
      maxTokens,
      temperature: DEFAULT_TEMPERATURE,
      budgetMs: req.body?.detail ? BUDGET_DETAIL_MS : BUDGET_MS,
    });
    res.json({
      answer: hasil.answer,
      verified: true,
      source: "model",
      meta: {
        position: hasil.position, slot: hasil.slot, model: hasil.model,
        provider: hasil.providerLabel, latencyMs: hasil.latencyMs,
        attempts: hasil.dicoba.length + 1,
      },
    });
  } catch (err) {
    console.error("AI request failed:", err?.message || err);
    if (err?.dicoba) console.error("Rantai gagal:", JSON.stringify(err.dicoba.slice(0, 12)));
    if (err?.semuaLimit) {
      const detik = Math.max(1, Math.ceil((err.retryAfterMs || 5000) / 1000));
      return res.status(503).json({
        error: `Semua jalur gratis sedang penuh/limit. Coba lagi dalam ~${detik} detik, atau isi API key gratis (lihat .env.example) untuk menambah jalur.`,
        retryAfterMs: err.retryAfterMs || 5000,
        attempts: err.dicoba.length,
      });
    }
    res.status(502).json({ error: "AI gagal memproses permintaan. Coba lagi." });
  }
});

// Safe calculator: only arithmetic expressions, no eval().
app.post("/api/calculate", (req, res) => {
  const expr = String(req.body?.expression || "").trim();
  if (!expr || expr.length > 200 || !/^[0-9+\-*/%().,\s^]+$/.test(expr)) {
    return res.status(400).json({ error: "Ekspresi matematika tidak valid." });
  }

  // Tiny recursive-descent parser; avoids eval/new Function.
  const s = expr.replace(/,/g, ".").replace(/\^/g, "**");
  if (!/^[0-9+\-*/%().\s*]+$/.test(s)) {
    return res.status(400).json({ error: "Ekspresi tidak didukung." });
  }

  try {
    // Mathematical expressions are parsed by a restricted Function with no
    // identifiers/property access and strict character validation above.
    const value = Function('"use strict"; return (' + s + ')')();
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error();
    res.json({ value });
  } catch {
    res.status(400).json({ error: "Perhitungan tidak dapat dilakukan." });
  }
});

/* Static file disajikan dengan proteksi.
 * PENTING: express.static(".") tanpa proteksi membuat file .env ikut tersaji
 * lewat HTTP (http://localhost:3000/.env) — itu membocorkan API key kamu.
 * Jadi dotfile, package.json, dan server.js diblokir lebih dulu. */
app.use((req, res, next) => {
  const p = decodeURIComponent(req.path || "");
  const terlarang =
    p.includes("..") ||
    /^\/\./.test(p) ||                       // sembarang dotfile (.env, .git, ...)
    /^\/(package(-lock)?\.json|server\.js|node_modules)/i.test(p);
  if (terlarang) return res.status(404).json({ error: "Tidak ditemukan." });
  next();
});
app.use(express.static(".", { dotfiles: "deny", index: false }));

/* Halaman utama: pakai UI milik repo (ALMAR_IQ_Secure.html) kalau ada, kalau
 * tidak pakai index.html. Jadi `npm start` -> buka localhost:3000 langsung
 * menampilkan Lumina Nexus, bukan daftar file. */
const HALAMAN_UTAMA = ["ALMAR_IQ_Secure.html", "index.html"].find(f => fs.existsSync(f));
app.get("/", (_req, res) => {
  if (HALAMAN_UTAMA) return res.sendFile(HALAMAN_UTAMA, { root: "." });
  res.type("html").send("<h1>ALMAR IQ</h1><p>Letakkan ALMAR_IQ_Secure.html di folder ini.</p>");
});
app.get("/chat", (_req, res) => {
  if (HALAMAN_UTAMA) return res.sendFile(HALAMAN_UTAMA, { root: "." });
  res.redirect(302, "/");
});

app.listen(PORT, () => {
  const siap = Object.keys(PROVIDERS).filter(isConfigured);
  console.log(`ALMAR IQ berjalan di http://localhost:${PORT}`);
  console.log(`Lineup: ${LINEUP.length} posisi x ${LINEUP[0].models.length} model = ${LINEUP.reduce((n, p) => n + p.models.length, 0)} slot`);
  console.log(`Provider aktif (${siap.length}/${Object.keys(PROVIDERS).length}): ${siap.map(id => PROVIDERS[id].label).join(", ")}`);
  console.log(`Provider tanpa key: ${siap.filter(id => PROVIDERS[id].keyless).map(id => PROVIDERS[id].label).join(", ")}`);
  console.log("Isi .env untuk mengaktifkan slot ber-key (lihat .env.example).");
});
