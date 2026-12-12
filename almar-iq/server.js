/* ============================================================
 * ALMAR IQ — Verified AI (multi-gateway)
 * ------------------------------------------------------------
 * Satu key, satu gateway aktif. Semua gateway OpenAI-compatible,
 * daftarnya ada di providers.mjs:
 *
 *   freellmapi  http://127.0.0.1:3001/v1      485 model gratis, lokal di HP
 *   openrouter  https://openrouter.ai/api/v1  model :free tanpa kartu
 *   kilo        https://ai-gateway.kilo.ai/api/v1  200 req/jam
 *   vercel      https://ai-gateway.vercel.sh/v1    $5/bulan, wajib kartu
 *   experiential https://api.experientiallabs.ai/v1  1.200+ model
 *
 * Pemilihan: PROVIDER=… di .env → kalau kosong, dikenali dari bentuk
 * key → kalau masih ragu, experiential.
 *
 * Rantai cadangan berjalan di tingkat MODEL: kalau satu slug gagal /
 * limit / kosong, server pindah ke model berikutnya di posisi yang
 * sama. Pengguna tidak melihat error selama masih ada satu yang hidup.
 *
 * Jalankan  :  npm start      →  http://localhost:3000
 * Cek key   :  npm run check
 * Katalog   :  npm run models
 * ============================================================ */

import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import OpenAI from "openai";
import fs from "node:fs";
import { spawn } from "node:child_process";
import {
  PROVIDERS,
  providerConfig,
  buildLineup,
  isModelGratis,
} from "./providers.mjs";

/* .env dibaca sebelum apa pun — lihat env.mjs */
import { muatEnv } from "./env.mjs";
muatEnv();

const app = express();
const PORT = Number(process.env.PORT || 3000);
/* HOST=0.0.0.0 membuka akses dari perangkat lain di Wi-Fi yang sama (mis. HP → laptop).
 * Default 127.0.0.1 = hanya perangkat ini yang bisa mengakses. */
const HOST = process.env.HOST || "127.0.0.1";
/* BUKA_BROWSER=1 → otomatis membuka browser saat server siap (enak di Termux). */
const BUKA_BROWSER = /^(1|true|yes)$/i.test(process.env.BUKA_BROWSER || "");
const MAX_OUTPUT_TOKENS = Number(process.env.MAX_OUTPUT_TOKENS || 1500);
const DEFAULT_TEMPERATURE = Number(process.env.TEMPERATURE || 0.2);
const BUDGET_MS = Number(process.env.SERVER_BUDGET_MS || 24000);
const BUDGET_DETAIL_MS = Number(process.env.SERVER_BUDGET_DETAIL_MS || 27000);

/* Kalau true: hanya model berbiaya $0 yang dipakai (tidak menyentuh kredit). */
const HANYA_GRATIS = /^(1|true|yes)$/i.test(process.env.HANYA_MODEL_GRATIS || "");

/* ============================================================
 * 1. PROVIDER — dipilih otomatis dari key di .env
 *    PROVIDER=freellmapi | openrouter | kilo | vercel | experiential
 * ============================================================ */
const P = providerConfig();
const PROVIDER = {
  id: P.id,
  label: P.label,
  baseURL: P.baseURL,
  env: P.env,
  catatan: P.catatan,
  daftar: P.daftar,
};

const key = () => P.key || "";

/* ============================================================
 * 2. LINEUP — dibangun dari providers.mjs
 * ============================================================ */
const LINEUP = buildLineup(P.id);
const M = (model, note) => ({ model, note });
const isGratis = (model) => isModelGratis(P.id, model);

const MODE_KEYS = {
  coding: "tangan", code: "tangan", kode: "tangan",
  general: "kapten", umum: "kapten",
  search: "pencari", cari: "pencari", riset: "pencari",
  reasoning: "otak", think: "otak", nalar: "otak",
  vision: "mata", gambar: "mata", foto: "mata",
  writing: "penulis", tulis: "penulis", nulis: "penulis",
  fast: "kilat", cepat: "kilat", kilat: "kilat",
  classify: "sapu", klasifikasi: "sapu", label: "sapu",
  long: "dayung", panjang: "dayung", dokumen: "dayung",
  volume: "gudang", backup: "pengganti", cadangan: "pengganti",
};

const ALIASES = [
  { key: "kapten", words: ["umum", "serbaguna", "kapten", "general", "chat"] },
  { key: "otak", words: ["logika", "matematika", "analisis", "reasoning", "nalar", "hitung"] },
  { key: "tangan", words: ["kode", "koding", "coding", "program", "bug", "javascript", "python", "refactor"] },
  { key: "pencari", words: ["cari", "riset", "sumber", "berita", "research", "web"] },
  { key: "mata", words: ["gambar", "foto", "screenshot", "vision", "diagram", "pdf"] },
  { key: "penulis", words: ["tulis", "copywriting", "artikel", "ringkas", "terjemah", "translate"] },
  { key: "dayung", words: ["panjang", "dokumen", "buku", "laporan", "konteks", "rangkum"] },
  { key: "kilat", words: ["cepat", "kilat", "latensi", "realtime", "voice", "streaming"] },
  { key: "sapu", words: ["klasifikasi", "label", "sentimen", "moderasi", "massal", "batch"] },
  { key: "gudang", words: ["volume", "banyak", "tanpa batas", "unlimited", "borongan"] },
  { key: "pengganti", words: ["cadangan", "fallback", "pengganti", "backup"] },
];

/* ============================================================
 * 3. KLIEN & COOLDOWN
 *    Cooldown sekarang per-MODEL (dulu per-provider), karena semua
 *    model keluar dari satu provider yang sama.
 * ============================================================ */
let client = null;
const modelCooldown = new Map();  // model → timestamp boleh dipakai lagi
const providerCooldown = { until: 0, alasan: "" };

function isConfigured() { return Boolean(key()) || Boolean(P.bolehTanpaKey); }

function clientFor() {
  if (client) return client;
  client = new OpenAI({
    baseURL: PROVIDER.baseURL,
    apiKey: key() || "tanpa-key",
    timeout: 90_000,
    maxRetries: 0,
    /* OpenRouter menghargai X-Title / HTTP-Referer; gateway lain mengabaikan. */
    defaultHeaders: P.extraHeaders || undefined,
  });
  return client;
}

function inCooldown(model) {
  const until = modelCooldown.get(model);
  if (!until) return false;
  if (Date.now() < until) return true;
  modelCooldown.delete(model);
  return false;
}

function setCooldown(model, ms, alasan) {
  modelCooldown.set(model, Date.now() + ms);
  console.warn(`[cooldown] ${model} ${Math.round(ms / 1000)}s — ${alasan}`);
}

/* ============================================================
 * 4. PANGGIL SATU MODEL
 * ============================================================ */
async function callModel(model, messages, { maxTokens, temperature, timeoutMs = 45_000 }) {
  const c = clientFor();
  const base = { model, messages, max_tokens: maxTokens };
  const full = { ...base, temperature };

  const mulai = Date.now();
  let res;
  try {
    res = await c.chat.completions.create(full, { timeout: timeoutMs });
  } catch (e) {
    // sebagian model menolak temperature → ulang dengan body minimal
    if (e?.status === 400) {
      res = await c.chat.completions.create(base, { timeout: timeoutMs });
    } else {
      throw e;
    }
  }
  const text = (res?.choices?.[0]?.message?.content || "").trim();
  if (!text) throw new Error("EMPTY_RESPONSE");
  return {
    text,
    latencyMs: Date.now() - mulai,
    usage: res?.usage || null,
    model: res?.model || model,
  };
}

/* ============================================================
 * 5. PEMILIH POSISI
 * ============================================================ */
function posisiByKey(k) {
  return LINEUP.find((p) => p.key === k) || null;
}

function resolvePosition(input) {
  if (!input) return null;
  const s = String(input).toLowerCase().trim();
  return (
    LINEUP.find((p) => p.key === s || p.label.toLowerCase().includes(s)) ||
    (MODE_KEYS[s] ? posisiByKey(MODE_KEYS[s]) : null) ||
    (ALIASES.find((a) => a.words.some((w) => s.includes(w)))
      ? posisiByKey(ALIASES.find((a) => a.words.some((w) => s.includes(w))).key)
      : null)
  );
}

function detectPosition(text) {
  const s = String(text || "").toLowerCase();
  if (s.length > 6000) return posisiByKey("dayung");
  const urut = ["pencari", "mata", "tangan", "penulis", "otak", "kilat", "sapu", "gudang"];
  for (const k of urut) {
    const a = ALIASES.find((x) => x.key === k);
    if (a && a.words.some((w) => s.includes(w))) return posisiByKey(k);
  }
  return posisiByKey("kapten");
}

/* ============================================================
 * 6. RANTAI MODEL
 *    Semua model dari posisi → lalu posisi "pengganti" sebagai ekor.
 *    Urutan dipertahankan: gratis dulu, baru kredit.
 * ============================================================ */
async function runChain({ messages, position, maxTokens, temperature, budgetMs = BUDGET_MS }) {
  const dasar = position?.models?.length ? position.models : posisiByKey("kapten").models;
  const ekor = posisiByKey("pengganti").models;

  const daftar = [];
  const terlihat = new Set();
  for (const m of [...dasar, ...ekor]) {
    if (terlihat.has(m.model)) continue;
    terlihat.add(m.model);
    daftar.push(m);
  }

  const dicoba = [];
  const mulai = Date.now();
  const sisa = () => budgetMs - (Date.now() - mulai);
  let slot = 0;

  for (const entry of daftar) {
    if (sisa() < 2500) {
      dicoba.push({ slot: slot + 1, model: entry.model, status: "dilewati: batas waktu" });
      break;
    }
    slot++;

    if (HANYA_GRATIS && !isGratis(entry.model)) {
      dicoba.push({ slot, model: entry.model, status: "dilewati: bukan model gratis (HANYA_MODEL_GRATIS=1)" });
      continue;
    }
    if (Date.now() < providerCooldown.until) {
      dicoba.push({ slot, model: entry.model, status: `dilewati: provider cooldown (${providerCooldown.alasan})` });
      continue;
    }
    if (inCooldown(entry.model)) {
      dicoba.push({ slot, model: entry.model, status: "dilewati: cooldown" });
      continue;
    }

    try {
      let out;
      try {
        out = await callModel(entry.model, messages, {
          maxTokens,
          temperature,
          timeoutMs: Math.max(4000, Math.min(30000, sisa() - 1200)),
        });
      } catch (e) {
        if (e?.status === 429 && sisa() > 6000) {
          await new Promise((r) => setTimeout(r, 1200 + Math.random() * 1200));
          out = await callModel(entry.model, messages, {
            maxTokens,
            temperature,
            timeoutMs: Math.max(4000, Math.min(20000, sisa() - 1200)),
          });
        } else {
          throw e;
        }
      }
      return {
        answer: out.text,
        model: out.model,
        modelDiminta: entry.model,
        providerLabel: PROVIDER.label,
        position: position?.label || "Kapten · serba bisa",
        slot,
        latencyMs: out.latencyMs,
        usage: out.usage,
        gratis: isGratis(entry.model),
        dicoba,
      };
    } catch (e) {
      const status = e?.status;
      const pesan = (e?.message || String(e)).slice(0, 160);
      dicoba.push({ slot, model: entry.model, status: status ? `HTTP ${status}` : pesan });

      if (status === 401 || status === 403) {
        providerCooldown.until = Date.now() + 10 * 60_000;
        providerCooldown.alasan = "key ditolak (401/403)";
        console.warn(`[fatal] key ditolak — periksa ${PROVIDER.env}`);
        break;
      } else if (status === 402) {
        /* 402 di gateway lokal (freeLLMAPI) sering cuma = provider upstream
         * yang sedang kosong, bukan tagihan kita. Jangan kunci 30 menit. */
        const menit = P.id === "freellmapi" ? 2 : 30;
        setCooldown(entry.model, menit * 60_000, "kredit/kuota habis (402)");
      } else if (status === 429) {
        setCooldown(entry.model, 30_000, "rate limit (429)");
      } else if (status === 404) {
        setCooldown(entry.model, 10 * 60_000, "slug tidak ada di katalog (404)");
      } else if (status >= 500) {
        setCooldown(entry.model, 30_000, "server error");
      } else if (!status && /timed out|timeout|abort/i.test(pesan)) {
        setCooldown(entry.model, 20_000, "timeout");
      } else if (status === 400) {
        setCooldown(entry.model, 10 * 60_000, "model menolak parameter (400)");
      }
      console.error(`[gagal] ${entry.model} → ${status || pesan}`);
    }
  }

  const err = new Error("SEMUA_MODEL_GAGAL");
  err.dicoba = dicoba;
  err.keyDitolak = Date.now() < providerCooldown.until && /key/i.test(providerCooldown.alasan);
  const nyata = dicoba.filter((d) => !/dilewati/i.test(d.status));
  err.semuaKredit = nyata.length > 0 && nyata.every((d) => /402/.test(d.status));
  err.semuaLimit = !err.semuaKredit && nyata.length > 0 && nyata.every((d) => /429|cooldown|batas waktu|timeout/i.test(d.status));
  err.semua404 = nyata.length > 0 && nyata.every((d) => /404/.test(d.status));
  err.provider = P.id;
  err.providerLabel = P.label;
  const beku = [...modelCooldown.values()].filter((t) => t > Date.now());
  err.retryAfterMs = beku.length ? Math.min(...beku.map((t) => t - Date.now())) : 0;
  throw err;
}

/* ============================================================
 * 7. MIDDLEWARE & PROMPT
 * ============================================================ */
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "512kb" }));

const limiter = rateLimit({
  windowMs: 60_000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  /* /api/health dipanggil berkala oleh UI — jangan makan kuota. */
  skip: (req) => req.path === "/health",
});
app.use("/api/", limiter);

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

/* Batasi ukuran total, bukan cuma per pesan — 16 x 12.000 karakter bisa
 * melebihi batas body dan model yang konteksnya pendek akan menolak. */
const BATAS_TOTAL_KARAKTER = 48_000;

function cleanMessages(messages) {
  if (!Array.isArray(messages)) return [];

  const bersih = messages
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 12_000) }))
    .filter((m) => m.content.length > 0)
    .slice(-16);

  /* buang pesan terlama sampai muat */
  let total = bersih.reduce((n, m) => n + m.content.length, 0);
  while (bersih.length > 1 && total > BATAS_TOTAL_KARAKTER) {
    total -= bersih[0].content.length;
    bersih.shift();
  }
  /* pesan terakhir harus dari user */
  while (bersih.length && bersih[bersih.length - 1].role !== "user") bersih.pop();
  return bersih;
}

/* ============================================================
 * 8. ENDPOINT
 * ============================================================ */
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    apiConfigured: isConfigured(),
    tools: ["chat", "calculate", "lineup"],
    version: "verified-4-single",
    provider: {
      id: PROVIDER.id,
      label: PROVIDER.label,
      baseURL: PROVIDER.baseURL,
      env: PROVIDER.env,
      configured: isConfigured(),
      note: PROVIDER.catatan,
    },
    pilihan: Object.entries(PROVIDERS).map(([id, p]) => ({
      id, label: p.label, env: p.env, baseURL: p.baseURL, aktif: id === PROVIDER.id,
    })),
    /* dipakai index.html: daftar gateway + status key-nya */
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({
      id,
      label: p.label,
      note: p.catatan,
      configured: p.envs.some((e) => Boolean((process.env[e] || "").trim())),
      aktif: id === PROVIDER.id,
    })),
    hanyaModelGratis: HANYA_GRATIS,
    cooldown: [...modelCooldown.entries()]
      .filter(([, t]) => t > Date.now())
      .map(([model, t]) => ({ model, sisaDetik: Math.ceil((t - Date.now()) / 1000) })),
    uptimeDetik: Math.round(process.uptime()),
    node: process.version,
    positions: LINEUP.length,
    models: LINEUP.reduce((n, p) => n + p.models.length, 0),
    slots: LINEUP.reduce((n, p) => n + p.models.length, 0),
  });
});

app.get("/api/lineup", (_req, res) => {
  res.json({
    provider: PROVIDER.label,
    total: LINEUP.reduce((n, p) => n + p.models.length, 0),
    positions: LINEUP.map((p) => ({
      key: p.key,
      label: p.label,
      alasan: p.alasan,
      models: p.models.map((m, i) => ({
        slot: i + 1,
        model: m.model,
        gratis: isGratis(m.model),
        catatan: m.note,
        siap: isConfigured(),
        cooldown: inCooldown(m.model),
      })),
    })),
  });
});

/* Katalog model yang BENAR-BENAR ada di gateway aktif, plus diff lineup.
 * Dipakai UI untuk menandai slot yang pasti 404 dan halaman /models. */
let cacheKatalog = { at: 0, ids: null, error: null };

async function ambilKatalog({ paksa = false } = {}) {
  const TTL = 5 * 60_000;
  if (!paksa && cacheKatalog.ids && Date.now() - cacheKatalog.at < TTL) return cacheKatalog;

  if (!isConfigured() && !P.bolehTanpaKey) {
    cacheKatalog = { at: Date.now(), ids: null, error: "key belum diisi" };
    return cacheKatalog;
  }
  try {
    const r = await clientFor().models.list();
    const ids = (r?.data || []).map((m) => m.id).filter(Boolean).sort();
    cacheKatalog = { at: Date.now(), ids, error: null };
  } catch (e) {
    cacheKatalog = {
      at: Date.now(),
      ids: null,
      error: e?.status ? `HTTP ${e.status}` : (e?.message || String(e)).slice(0, 120),
    };
  }
  return cacheKatalog;
}

app.get("/api/models", async (req, res) => {
  const paksa = /^(1|true|yes)$/i.test(String(req.query?.refresh || ""));
  const k = await ambilKatalog({ paksa });
  const set = k.ids ? new Set(k.ids) : null;

  const posisi = LINEUP.map((p) => ({
    key: p.key,
    label: p.label,
    models: p.models.map((m, i) => ({
      slot: i + 1,
      model: m.model,
      gratis: isGratis(m.model),
      ada: set ? set.has(m.model) : null,
    })),
  }));

  const semua = LINEUP.flatMap((p) => p.models.map((m) => m.model));
  const hilang = set ? [...new Set(semua.filter((m) => !set.has(m)))].sort() : [];

  res.json({
    provider: { id: P.id, label: P.label, baseURL: P.baseURL },
    total: k.ids?.length ?? null,
    error: k.error,
    diambil: k.at ? new Date(k.at).toISOString() : null,
    ids: k.ids ? k.ids.slice(0, 500) : null,
    posisi,
    lineupHilang: hilang,
    lineupCocok: set ? semua.length - semua.filter((m) => !set.has(m)).length : null,
    lineupTotal: semua.length,
  });
});

app.post("/api/chat", async (req, res) => {
  if (!isConfigured()) {
    return res.status(503).json({
      error:
        `Key ${PROVIDER.label} belum diisi.\n` +
        `Buat file .env di folder ini, isi: ${PROVIDER.env}=...\n` +
        `Atau jalankan: npm run setup`,
      env: PROVIDER.env,
      provider: PROVIDER.id,
      daftar: PROVIDER.daftar || null,
    });
  }

  const messages = cleanMessages(req.body?.messages);
  if (!messages.length) return res.status(400).json({ error: "Pesan tidak valid." });

  const terakhir = [...messages].reverse().find((m) => m.role === "user")?.content || "";

  const mode = String(req.body?.mode || "").toLowerCase();
  const kunciMode = MODE_KEYS[mode] || null;
  const pakaiOtak =
    req.body?.think === true &&
    (!req.body?.position || String(req.body.position).toLowerCase() === "general");

  const position =
    resolvePosition(req.body?.position) ||
    (req.body?.model
      ? {
          key: "manual",
          label: "Pilih manual",
          models: [M(String(req.body.model), "manual")],
        }
      : null) ||
    (pakaiOtak ? posisiByKey("otak") : kunciMode ? posisiByKey(kunciMode) : null) ||
    detectPosition(terakhir);

  const catatan = [];
  if (req.body?.detail)
    catatan.push(
      "Mode DETAIL aktif: jawab lebih mendalam, bertahap, sertakan alasan dan contoh bila perlu, namun tetap mudah dipahami."
    );
  if (req.body?.think)
    catatan.push("Mode THINK aktif: lakukan penalaran bertahap lebih dulu, periksa ulang langkah dan angka sebelum memberi kesimpulan.");

  const systemPrompt = catatan.length
    ? SYSTEM + "\n" + catatan.map((c) => "- " + c).join("\n")
    : SYSTEM;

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
        provider: hasil.providerLabel,
        providerId: P.id,
        position: hasil.position,
        slot: hasil.slot,
        model: hasil.model,
        gratis: hasil.gratis,
        latencyMs: hasil.latencyMs,
        attempts: hasil.dicoba.length + 1,
        usage: hasil.usage,
      },
    });
  } catch (err) {
    console.error("AI request failed:", err?.message || err);
    if (err?.dicoba) console.error("Rantai gagal:", JSON.stringify(err.dicoba.slice(0, 12)));

    if (err?.keyDitolak) {
      return res.status(401).json({
        error:
          `Key ${PROVIDER.env} ditolak oleh ${P.label}.\n` +
          `Buat key baru di ${P.daftar || "dashboard provider"} lalu tempel di .env.`,
        provider: P.id,
        daftar: P.daftar || null,
      });
    }
    if (err?.semuaKredit) {
      return res.status(402).json({
        error:
          `Semua model menolak karena kredit/billing (402). Ini bukan error sementara.\n` +
          `Provider aktif: ${P.label}.\n` +
          (P.id === "experiential"
            ? "Verifikasi kartu di https://platform.experientiallabs.ai/credits (hold $1, dilepas otomatis)."
            : "Periksa saldo/kartu di dashboard provider, atau ganti provider di .env."),
        provider: P.id,
        attempts: err.dicoba.length,
      });
    }
    if (err?.semua404) {
      return res.status(502).json({
        error:
          `Semua slug model tidak ada di ${P.label} (404).\n` +
          `Lineup di providers.mjs tidak cocok dengan provider aktif.\n` +
          `Jalankan: npm run models — untuk melihat id yang benar-benar tersedia.`,
        provider: P.id,
        attempts: err.dicoba.length,
      });
    }
    if (err?.semuaLimit) {
      const detik = Math.max(1, Math.ceil((err.retryAfterMs || 5000) / 1000));
      return res.status(503).json({
        error: `Semua model sedang limit. Coba lagi dalam ~${detik} detik.`,
        retryAfterMs: err.retryAfterMs || 5000,
        attempts: err.dicoba.length,
      });
    }
    res.status(502).json({
      error: `AI gagal memproses permintaan (${P.label}). Coba lagi.`,
      provider: P.id,
    });
  }
});

/* Endpoint /api/* yang tidak dikenal → JSON, bukan HTML 404. */
// Safe calculator: only arithmetic expressions, no eval of user content.
app.post("/api/calculate", (req, res) => {
  const expr = String(req.body?.expression || "").trim();
  if (!expr || expr.length > 200 || !/^[0-9+\-*/%().,\s^]+$/.test(expr)) {
    return res.status(400).json({ error: "Ekspresi matematika tidak valid." });
  }
  const s = expr.replace(/,/g, ".").replace(/\^/g, "**");
  if (!/^[0-9+\-*/%().\s*]+$/.test(s)) {
    return res.status(400).json({ error: "Ekspresi tidak didukung." });
  }
  /* cegah 9****3 (bisa jadi error sintaks / lambat) */
  if (/\*\*\s*\*/.test(s) || s.length > 200) {
    return res.status(400).json({ error: "Ekspresi tidak didukung." });
  }
  try {
    const value = Function('"use strict"; return (' + s + ")")();
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error();
    res.json({ value });
  } catch {
    res.status(400).json({ error: "Perhitungan tidak dapat dilakukan." });
  }
});

/* Endpoint /api/* yang tidak dikenal → JSON, bukan HTML 404. */
app.use("/api/", (_req, res) => res.status(404).json({ error: "Endpoint tidak ditemukan." }));

/* Static file dengan proteksi.
 * JANGAN pakai express.static(".") tanpa ini — /.env akan tersaji lewat HTTP
 * dan API key kamu bocor ke siapa pun yang membuka URL-nya. */
/* Hanya aset web yang boleh disajikan. Daftar-putih ini lebih aman daripada
 * daftar-hitam: file baru (.mjs, .log, .bak, hasil backup) otomatis tidak
 * pernah bisa diunduh lewat HTTP. */
const EKSTENSI_BOLEH = new Set([
  ".html", ".css", ".js", ".mjs", // index.html boleh memuat /app.js kalau nanti dipisah
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".ico",
  ".woff", ".woff2", ".ttf", ".webmanifest", ".json",
]);

app.use((req, res, next) => {
  let p;
  try {
    p = decodeURIComponent(req.path || "");
  } catch {
    return res.status(400).json({ error: "Permintaan tidak valid." });
  }

  if (p.includes("..") || p.includes("\0") || /^\/\./.test(p)) {
    return res.status(404).json({ error: "Tidak ditemukan." });
  }

  const nama = p.split("/").pop() || "";
  const titik = nama.lastIndexOf(".");
  const ekst = titik >= 0 ? nama.slice(titik).toLowerCase() : "";

  if (ekst && !EKSTENSI_BOLEH.has(ekst)) {
    return res.status(404).json({ error: "Tidak ditemukan." });
  }

  const relatif = p.slice(1);
  const diSubfolder = relatif.includes("/");
  const folderAtas = relatif.split("/")[0];

  /* Subfolder yang boleh diakses hanya ini (aset UI). Semua kode server,
   * node_modules, .git, dsb. tidak pernah tersaji. */
  const FOLDER_BOLEH = new Set(["assets", "img", "fonts", "static"]);

  if (diSubfolder && !FOLDER_BOLEH.has(folderAtas)) {
    return res.status(404).json({ error: "Tidak ditemukan." });
  }
  /* Di root hanya halaman .html — server.js, providers.mjs, *.json dan
   * sejenisnya tidak pernah disajikan. */
  if (!diSubfolder && ekst && ekst !== ".html") {
    return res.status(404).json({ error: "Tidak ditemukan." });
  }

  next();
});
app.use(express.static(".", { dotfiles: "deny", index: false }));

/* app.html = UI baru (satu file, tanpa CDN). ALMAR_IQ_Secure.html dan
 * index.html tetap dilayani lewat /secure dan /classic supaya tidak hilang. */
const HALAMAN_UTAMA = ["app.html", "ALMAR_IQ_Secure.html", "index.html"].find((f) => fs.existsSync(f));
const kirimHalaman = (_req, res) => {
  if (HALAMAN_UTAMA) return res.sendFile(HALAMAN_UTAMA, { root: "." });
  res.type("html").send("<h1>ALMAR IQ</h1><p>Letakkan app.html di folder ini.</p>");
};
app.get("/", kirimHalaman);
app.get("/chat", kirimHalaman);
/* /models dan /lineup dilayani halaman utama juga — UI membaca path */
app.get("/models", kirimHalaman);
app.get("/lineup", kirimHalaman);

/* Halaman lama tetap bisa dibuka, tidak ada yang hilang. */
function kirimFile(nama) {
  return (_req, res) =>
    fs.existsSync(nama)
      ? res.sendFile(nama, { root: "." })
      : res.status(404).json({ error: "Halaman tidak tersedia." });
}
app.get("/secure", kirimFile("ALMAR_IQ_Secure.html"));
app.get("/classic", kirimFile("index.html"));
app.get("/allstar", kirimFile("allstar.html"));

/* Buka browser bawaan: Termux punya `termux-open-url`, desktop punya `open`/`xdg-open`. */
function bukaBrowser(url) {
  const percobaan =
    process.platform === "darwin"
      ? [["open", [url]]]
      : process.platform === "win32"
      ? [["cmd", ["/c", "start", "", url]]]
      : [
          ["termux-open-url", [url]], // Android / Termux
          ["xdg-open", [url]],        // Linux desktop
        ];
  for (const [cmd, arg] of percobaan) {
    try {
      const p = spawn(cmd, arg, { stdio: "ignore", detached: true });
      p.on("error", () => {});
      p.unref();
      return true;
    } catch {
      /* coba berikutnya */
    }
  }
  return false;
}

app.listen(PORT, HOST, () => {
  const siap = isConfigured();
  const lokal = `http://localhost:${PORT}`;
  console.log(`ALMAR IQ berjalan di ${lokal}`);
  if (HOST === "0.0.0.0") {
    console.log(`Terbuka di jaringan lokal (port ${PORT}). Cek IP:  ifconfig wlan0 | grep inet`);
  }
  console.log(`Provider: ${PROVIDER.label} [${PROVIDER.id}] (${PROVIDER.baseURL})`);
  if (PROVIDER.id === "freellmapi") {
    console.log("  → dashboard: http://127.0.0.1:5173  ·  API: http://127.0.0.1:3001/v1");
    console.log("  → jalankan freeLLMAPI dulu, kalau tidak semua request akan gagal");
  }
  console.log(
    `Lineup: ${LINEUP.length} posisi · ${LINEUP.reduce((n, p) => n + p.models.length, 0)} slot model`
  );
  console.log(
    siap
      ? `Key: ✅ terbaca dari ${PROVIDER.env} (…${key().slice(-4)})`
      : `Key: ❌ belum ada — buat .env lalu isi ${PROVIDER.env}=...\n` +
        `        Kalau mau ganti provider, set PROVIDER=freellmapi|openrouter|kilo|vercel`
  );
  if (HANYA_GRATIS) console.log("Mode: HANYA_MODEL_GRATIS=1 (tidak menyentuh kredit)");
  console.log("Berhenti: Ctrl+C");
  if (BUKA_BROWSER) bukaBrowser(lokal);
});
