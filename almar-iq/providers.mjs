/* ============================================================
 * ALMAR IQ — konfigurasi provider
 * ------------------------------------------------------------
 * Semua gateway di sini OpenAI-compatible: cukup ganti baseURL + key.
 * Dipakai bersama oleh server.js, check-keys.js, dan setup.mjs.
 *
 * Cara memilih provider:
 *   1. Eksplisit  → PROVIDER=freellmapi di .env
 *   2. Otomatis   → dari key yang ada di .env (prefix-nya dikenali)
 *   3. Default    → experiential
 * ============================================================ */

export const PROVIDERS = {
  experiential: {
    label: "Experiential Labs",
    baseURL: "https://api.experientiallabs.ai/v1",
    env: "EXPERIENTIAL_API_KEY",
    envs: ["EXPERIENTIAL_API_KEY", "EXPLABS_API_KEY"],
    prefixes: ["xpl_"],
    catatan: "1.200+ model · model gratis core butuh verifikasi kartu",
    polaKey: /^xpl_[a-z0-9]{20,}$/i,
    contohKey: "xpl_…",
    daftar: "https://platform.experientiallabs.ai/settings/api-keys",
  },
  freellmapi: {
    label: "freeLLMAPI",
    baseURL: "http://127.0.0.1:3001/v1",
    env: "FREELMAPI_API_KEY",
    envs: ["FREELMAPI_API_KEY", "FREELMAPI_KEY"],
    prefixes: ["freellmapi-"],
    catatan: "485 model gratis · jalan lokal di HP · tanpa kartu",
    polaKey: /^freellmapi-[a-z0-9]+$/i,
    contohKey: "freellmapi-…",
    daftar: "http://127.0.0.1:5173/keys",
    lokal: true,
  },
  openrouter: {
    label: "OpenRouter",
    baseURL: "https://openrouter.ai/api/v1",
    env: "OPENROUTER_API_KEY",
    envs: ["OPENROUTER_API_KEY"],
    prefixes: ["sk-or-v1-", "sk-or-"],
    catatan: "model :free tanpa kartu · 20 req/menit · 50-1000 req/hari",
    polaKey: /^sk-or-v1-[A-Za-z0-9]+$/,
    contohKey: "sk-or-v1-…",
    daftar: "https://openrouter.ai/keys",
    extraHeaders: { "X-Title": "ALMAR IQ" },
  },
  kilo: {
    label: "Kilo AI Gateway",
    baseURL: "https://ai-gateway.kilo.ai/api/v1",
    env: "KILO_API_KEY",
    envs: ["KILO_API_KEY", "KILOCODE_API_KEY"],
    prefixes: ["kilo-"],
    catatan: "380+ model · 200 req/jam · model gratis bisa tanpa key",
    polaKey: /^kilo-[A-Za-z0-9_-]+$/,
    contohKey: "kilo-…",
    daftar: "https://kilo.ai",
    bolehTanpaKey: true,
  },
  vercel: {
    label: "Vercel AI Gateway",
    baseURL: "https://ai-gateway.vercel.sh/v1",
    env: "AI_GATEWAY_API_KEY",
    envs: ["AI_GATEWAY_API_KEY", "VERCEL_AI_GATEWAY_KEY"],
    prefixes: [],
    catatan: "$5 kredit/bulan · WAJIB daftar kartu",
    contohKey: "(lihat dashboard Vercel)",
    daftar: "https://vercel.com/dashboard/ai-gateway",
  },
};

export const PROVIDER_DEFAULT = "experiential";

/* ------------------------------------------------------------
 * 11 posisi — struktur tetap, isi model beda per provider.
 * ------------------------------------------------------------ */
export const POSISI = [
  { key: "kapten", label: "Kapten · serba bisa", alasan: "Dipanggil paling sering — harus kuat di hampir semua hal." },
  { key: "otak", label: "Otak · penalaran berat", alasan: "Logika, matematika, analisis berlapis." },
  { key: "tangan", label: "Tangan · koding", alasan: "Sintaks, refactor, debugging, baca repo." },
  { key: "pencari", label: "Pencari · riset & web", alasan: "Rangkum sumber, bandingkan fakta, cari konteks." },
  { key: "mata", label: "Mata · gambar & vision", alasan: "Baca screenshot, diagram, foto dokumen." },
  { key: "penulis", label: "Penulis · tulis & rapikan", alasan: "Copywriting, ringkas, ganti nada, terjemah." },
  { key: "dayung", label: "Dayung · dokumen panjang", alasan: "Konteks jutaan token: buku, laporan, kontrak." },
  { key: "kilat", label: "Kilat · jawaban tercepat", alasan: "Latensi rendah: chat cepat, autocomplete, voice." },
  { key: "sapu", label: "Sapu · klasifikasi & batch", alasan: "Label, sentimen, moderasi, ekstraksi massal." },
  { key: "gudang", label: "Gudang · volume besar", alasan: "Banyak permintaan, biaya per token paling kecil." },
  { key: "pengganti", label: "Pengganti · cadangan", alasan: "Dipakai kalau posisi lain sedang limit semua." },
];

/* ------------------------------------------------------------
 * Model per provider. Slug diverifikasi dari katalog masing-masing
 * (Des 2026). Urutan = prioritas: paling andal & gratis dulu.
 * ------------------------------------------------------------ */
const MODELS = {
  experiential: {
    kapten: ["gpt-6-luna", "deepseek-v4.1-flash-1017", "deepseek-v4.1-flash", "claude-haiku-5.5", "qwen3.8-27b"],
    otak: ["deepseek-v4.1-flash-1017", "gpt-6-luna", "claude-sonnet-5.5", "gpt-5.2", "gemini-4-argon"],
    tangan: ["deepseek-v4.1-flash-1017", "gpt-6-luna", "claude-sonnet-5.5", "claude-opus-5.5", "qwen3.8-27b"],
    pencari: ["gpt-6-luna", "gemini-3.8-flash", "deepseek-v4.1-flash-1017", "gemini-4-argon", "kimi-k3.1-pro"],
    mata: ["gemini-4-argon", "claude-sonnet-5.5", "gpt-5", "gemini-3.8-flash", "claude-haiku-5.5"],
    penulis: ["claude-sonnet-5.5", "gpt-6-luna", "claude-opus-5.5", "deepseek-v4.1-flash-1017", "glm-5.3"],
    dayung: ["gpt-6-luna", "deepseek-v4.1-flash-1017", "kimi-k3", "claude-sonnet-5.5", "gemini-4-argon"],
    kilat: ["deepseek-v4.1-flash-1017", "gpt-6-luna", "claude-haiku-5.5", "gpt-4.1-nano", "gpt-5-nano"],
    sapu: ["deepseek-v4.1-flash-1017", "gpt-4.1-nano", "gpt-6-luna", "qwen3.8-27b", "claude-haiku-5.5"],
    gudang: ["deepseek-v4.1-flash-1017", "gpt-6-luna", "gpt-4.1-nano", "qwen3.8-27b", "glm-5.3-flash"],
    pengganti: ["gpt-6-luna", "deepseek-v4.1-flash-1017", "deepseek-v4.1-flash", "claude-haiku-5.5", "qwen3.8-27b"],
  },

  /* freeLLMAPI: id model gabungan dari banyak provider.
   * Yang dipilih = model yang punya BANYAK provider di belakangnya,
   * jadi paling jarang gagal. */
  freellmapi: {
    kapten: ["openai-gpt-oss-120b", "qwen/qwen3.8-27b", "glm-5.3-flash:free", "deepseek/deepseek-v4-flash", "gemini-3.8-flash"],
    otak: ["qwen/qwen3.8-max:free", "deepseek-ai/DeepSeek-V4-Pro", "glm-5.3:free", "nex-n2.5-pro-free", "MiniMax/MiniMax-M3"],
    tangan: ["openai-gpt-oss-120b", "qwen/qwen3.8-27b", "deepseek/deepseek-v4-flash", "glm-5.3:free", "qwen3.8-flash"],
    pencari: ["gemini-3.8-flash", "gemini-3.7-flash", "qwen3.8-flash", "glm-5.3-flash:free", "openai-gpt-oss-120b"],
    mata: ["gemini-3.8-flash", "qwen/qwen3.8-27b", "@cf/qwen/qwen3.8-27b", "gemini-3.7-flash", "glm-5.3-flash:free"],
    penulis: ["glm-5.3:free", "qwen/qwen3.8-max:free", "gemini-3.8-flash", "openai-gpt-oss-120b", "qwen/qwen3.8-27b"],
    dayung: ["gemini-3.8-flash", "deepseek/deepseek-v4-flash", "glm-5.3-flash:free", "qwen3.8-flash", "qwen/qwen3.8-27b"],
    kilat: ["glm-4-7-flash:free", "qwen3.8-flash", "openai-gpt-oss-20b", "gemini-3.8-flash", "glm-5.3-flash:free"],
    sapu: ["openai-gpt-oss-20b", "glm-4-7-flash:free", "qwen3.8-flash", "glm-5.3-flash:free", "openai-gpt-oss-120b"],
    gudang: ["openai-gpt-oss-20b", "glm-4-7-flash:free", "qwen3.8-flash", "glm-5.3-flash:free", "qwen/qwen3.8-27b"],
    pengganti: ["openai-gpt-oss-20b", "glm-4-7-flash:free", "qwen/qwen3.8-27b", "gemini-3.8-flash", "openai-gpt-oss-120b"],
  },

  openrouter: {
    kapten: ["qwen/qwen3.8-27b:free", "nvidia/nemotron-3-ultra-550b-a55b:free", "google/gemma-4-31b-it:free", "nvidia/nemotron-3.5-lightning:free", "openrouter/free"],
    otak: ["nvidia/nemotron-3-ultra-550b-a55b:free", "qwen/qwen3.8-27b:free", "nvidia/nemotron-3-super-120b-a12b:free", "dots-studio/dots-3-note-preview:free", "openrouter/free"],
    tangan: ["cohere/north-mini-code:free", "poolside/laguna-s-2.1:free", "qwen/qwen3.8-27b:free", "poolside/laguna-xs-2.1:free", "openrouter/free"],
    pencari: ["nvidia/nemotron-3-ultra-550b-a55b:free", "google/gemma-4-31b-it:free", "qwen/qwen3.8-27b:free", "nvidia/nemotron-3-super-120b-a12b:free", "openrouter/free"],
    mata: ["google/gemma-4-31b-it:free", "nvidia/nemotron-3.5-super-vl:free", "qwen/qwen3.8-27b:free", "google/gemma-4-26b-a4b-it:free", "openrouter/free"],
    penulis: ["qwen/qwen3.8-27b:free", "nvidia/nemotron-3-ultra-550b-a55b:free", "google/gemma-4-31b-it:free", "dots-studio/dots-3-note-preview:free", "openrouter/free"],
    dayung: ["nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3-super-120b-a12b:free", "nvidia/nemotron-3.5-lightning:free", "qwen/qwen3.8-27b:free", "openrouter/free"],
    kilat: ["nvidia/nemotron-3.5-lightning:free", "liquid/lfm-2.5-2.6b:free", "qwen/qwen3.8-27b:free", "google/gemma-4-26b-a4b-it:free", "openrouter/free"],
    sapu: ["nvidia/nemotron-3.5-lightning:free", "nvidia/nemotron-3.5-content-safety:free", "liquid/lfm-2.5-2.6b:free", "qwen/qwen3.8-27b:free", "openrouter/free"],
    gudang: ["nvidia/nemotron-3.5-lightning:free", "liquid/lfm-2.5-2.6b:free", "google/gemma-4-26b-a4b-it:free", "nvidia/nemotron-3-super-120b-a12b:free", "openrouter/free"],
    pengganti: ["openrouter/free", "qwen/qwen3.8-27b:free", "nvidia/nemotron-3.5-lightning:free", "google/gemma-4-31b-it:free", "nvidia/nemotron-3-super-120b-a12b:free"],
  },

  kilo: {
    kapten: ["nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-lightning:free", "kilo-auto/free", "baidu/ernie-5.5-flash-preview:free", "nvidia/nemotron-3-super-120b-a12b:free"],
    otak: ["nvidia/nemotron-3-ultra-550b-a55b:free", "reflection/beam-free", "nvidia/nemotron-3-super-120b-a12b:free", "nvidia/nemotron-3.5-lightning:free", "kilo-auto/free"],
    tangan: ["nvidia/nemotron-3-super-120b-a12b:free", "kilo-auto/free", "baidu/ernie-5.5-flash-preview:free", "nvidia/nemotron-3.5-lightning:free", "reflection/beam-free"],
    pencari: ["nvidia/nemotron-3-ultra-550b-a55b:free", "baidu/ernie-5.5-flash-preview:free", "nvidia/nemotron-3.5-lightning:free", "kilo-auto/free", "reflection/beam-free"],
    mata: ["nvidia/nemotron-3.5-super-vl:free", "nvidia/nemotron-3.5-lightning:free", "nvidia/nemotron-3-ultra-550b-a55b:free", "kilo-auto/free", "reflection/beam-free"],
    penulis: ["nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-lightning:free", "baidu/ernie-5.5-flash-preview:free", "kilo-auto/free", "reflection/beam-free"],
    dayung: ["nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-lightning:free", "nvidia/nemotron-3-super-120b-a12b:free", "baidu/ernie-5.5-flash-preview:free", "kilo-auto/free"],
    kilat: ["nvidia/nemotron-3.5-lightning:free", "kilo-auto/free", "nvidia/nemotron-3-super-120b-a12b:free", "baidu/ernie-5.5-flash-preview:free", "reflection/beam-free"],
    sapu: ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "nvidia/nemotron-3.5-lightning:free", "kilo-auto/free", "reflection/beam-free", "nvidia/nemotron-3-super-120b-a12b:free"],
    gudang: ["nvidia/nemotron-3.5-lightning:free", "kilo-auto/free", "nvidia/nemotron-3-super-120b-a12b:free", "baidu/ernie-5.5-flash-preview:free", "reflection/beam-free"],
    pengganti: ["kilo-auto/free", "nvidia/nemotron-3.5-lightning:free", "nvidia/nemotron-3-ultra-550b-a55b:free", "reflection/beam-free", "baidu/ernie-5.5-flash-preview:free"],
  },

  /* Vercel: katalog gratisnya berubah-ubah. Lineup ini titik awal —
   * jalankan `npm run models` untuk melihat id yang benar-benar tersedia. */
  vercel: {
    kapten: ["openai/gpt-5.4-mini", "anthropic/claude-haiku-4.5", "google/gemini-3.8-flash", "openai/gpt-5-mini", "meta/llama-4-70b"],
    otak: ["anthropic/claude-sonnet-4.5", "openai/gpt-5.2", "google/gemini-3.8-pro", "deepseek/deepseek-v4", "openai/gpt-5"],
    tangan: ["anthropic/claude-sonnet-4.5", "openai/gpt-5.2", "deepseek/deepseek-v4", "qwen/qwen3.8-27b", "anthropic/claude-haiku-4.5"],
    pencari: ["google/gemini-3.8-flash", "openai/gpt-5-mini", "anthropic/claude-haiku-4.5", "google/gemini-3.8-pro", "openai/gpt-5"],
    mata: ["google/gemini-3.8-flash", "anthropic/claude-sonnet-4.5", "openai/gpt-5", "google/gemini-3.8-pro", "anthropic/claude-haiku-4.5"],
    penulis: ["anthropic/claude-sonnet-4.5", "openai/gpt-5.2", "google/gemini-3.8-pro", "openai/gpt-5-mini", "anthropic/claude-haiku-4.5"],
    dayung: ["google/gemini-3.8-pro", "anthropic/claude-sonnet-4.5", "openai/gpt-5.2", "deepseek/deepseek-v4", "google/gemini-3.8-flash"],
    kilat: ["openai/gpt-5.4-mini", "anthropic/claude-haiku-4.5", "google/gemini-3.8-flash", "openai/gpt-5-nano", "openai/gpt-5-mini"],
    sapu: ["openai/gpt-5-nano", "openai/gpt-5.4-mini", "anthropic/claude-haiku-4.5", "google/gemini-3.8-flash", "meta/llama-4-70b"],
    gudang: ["openai/gpt-5-nano", "openai/gpt-5.4-mini", "google/gemini-3.8-flash", "meta/llama-4-70b", "anthropic/claude-haiku-4.5"],
    pengganti: ["openai/gpt-5.4-mini", "google/gemini-3.8-flash", "anthropic/claude-haiku-4.5", "openai/gpt-5-mini", "meta/llama-4-70b"],
  },
};

/* ------------------------------------------------------------
 * Deteksi provider
 * ------------------------------------------------------------ */

/** Ambil nilai env pertama yang terisi dari daftar nama. */
export function envOf(names, env = process.env) {
  for (const n of names) {
    const v = (env[n] || "").trim();
    if (v) return v;
  }
  return "";
}

/** Tebak provider dari bentuk key. */
export function detectDariKey(k) {
  const s = String(k || "").trim();
  if (!s) return null;
  for (const [id, p] of Object.entries(PROVIDERS)) {
    if (p.prefixes?.some((pre) => s.startsWith(pre))) return id;
  }
  return null;
}

/**
 * Tentukan provider yang dipakai.
 *   1. PROVIDER=<id> eksplisit
 *   2. key yang ada di .env (prefix dikenali)
 *   3. PROVIDER_DEFAULT
 */
export function resolveProvider(env = process.env) {
  const eksplisit = String(env.PROVIDER || "").trim().toLowerCase();
  if (eksplisit) {
    if (PROVIDERS[eksplisit]) return eksplisit;
    // kalau salah ketik, jangan diam — beri tahu
    console.warn(`[peringatan] PROVIDER="${eksplisit}" tidak dikenal.`);
    console.warn(`             pilihan: ${Object.keys(PROVIDERS).join(", ")}`);
  }
  for (const [id, p] of Object.entries(PROVIDERS)) {
    if (envOf(p.envs, env)) return id;
  }
  return PROVIDER_DEFAULT;
}

/** Provider + baseURL final (bisa ditimpa lewat <ENV>_BASE_URL). */
export function providerConfig(env = process.env) {
  const id = resolveProvider(env);
  const p = PROVIDERS[id];
  const key = envOf(p.envs, env);
  const urlEnv = p.env.replace(/_API_KEY$|_KEY$/, "_BASE_URL");
  const baseURL = (env[urlEnv] || "").trim() || p.baseURL;
  return { id, ...p, key, baseURL, urlEnv };
}

/** Bangun LINEUP untuk provider tertentu. */
export function buildLineup(id = PROVIDER_DEFAULT) {
  const daftar = MODELS[id] || MODELS[PROVIDER_DEFAULT];
  return POSISI.map((pos) => ({
    ...pos,
    models: (daftar[pos.key] || []).map((model) => ({ model, note: "" })),
  }));
}

/** Slug yang pasti $0 (dipakai HANYA_MODEL_GRATIS).
 *  Semua model di freeLLMAPI/Kilo/OpenRouter free sudah $0 by design;
 *  Experiential hanya 3 model core. */
export function isModelGratis(id, model) {
  const m = String(model || "");
  if (/:free$/.test(m)) return true;
  if (id === "freellmapi" || id === "kilo") return true;
  if (id === "openrouter") return /:free$/.test(m) || m === "openrouter/free";
  if (id === "experiential") {
    return ["gpt-6-luna", "deepseek-v4.1-flash-1017", "clef"].includes(m);
  }
  return false;
}
