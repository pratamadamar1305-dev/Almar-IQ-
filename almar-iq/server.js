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
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import OpenAI from "openai";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  PROVIDERS,
  providerConfig,
  buildLineup,
  isModelGratis,
} from "./providers.mjs";
import { jalankanAgent, surveiProyek, BATAS as BATAS_AGENT } from "./agent.mjs";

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

/* Folder kerja agent. Default: folder tempat server dijalankan (almar-iq).
 * AGENT_ROOT=/home/lu/proyek bisa dipakai kalau mau menggarap folder lain.
 * Agent TIDAK PERNAH bisa keluar dari folder ini. */
const AKAR_AGENT = fs.existsSync(process.env.AGENT_ROOT || "")
  ? fs.realpathSync(process.env.AGENT_ROOT)
  : process.cwd();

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
 * 2. LINEUP — adaptif terhadap katalog gateway
 *
 *    Fase 1 (mulai): pakai daftar statis dari providers.mjs, supaya
 *    server langsung hidup walau gateway belum menjawab.
 *    Fase 2 (≤6 dtk lagi, di latar): baca /v1/models dan bangun ulang
 *    lineup dari id yang benar-benar ada.
 *    Fase 3 (terus-menerus): model yang terbukti gagal (404/503/402)
 *    turun peringkat, model yang terbukti hidup naik.
 * ============================================================ */
let LINEUP = buildLineup(P.id);
const M = (model, note) => ({ model, note });
const isGratis = (model) => isModelGratis(P.id, model);

/* skor kesehatan per model: + naik kalau hidup, − turun kalau gagal.
 * Dipakai saat membangun ulang lineup, jadi model mati otomatis
 * pindah ke belakang tanpa perlu config apa pun. */
const skorModel = new Map();
const KATALOG = { ids: null, at: 0, error: null };

function imbuhSkor(model, delta) {
  const s = Math.max(-50, Math.min(30, (skorModel.get(model) || 0) + delta));
  skorModel.set(model, s);
}

/**
 * Bangun ulang lineup dari katalog.
 * Berjenjang: coba maks 6 dulu; kalau ada posisi kosong, ulangi dengan
 * batas lebih besar supaya tidak ada posisi yang mandek kosong.
 */
function bangunUlangLineup() {
  if (!KATALOG.ids?.length) return false;
  try {
    let baru = buildLineup(P.id, KATALOG.ids, { skor: skorModel, maks: 6 });
    let adaKosong = baru.some((p) => !p.models.length);
    if (adaKosong) baru = buildLineup(P.id, KATALOG.ids, { skor: skorModel, maks: 10 });
    const kosong = baru.filter((p) => !p.models.length).map((p) => p.label);
    LINEUP = baru;
    console.log(
      `[lineup] dibangun ulang dari katalog: ${KATALOG.ids.length} model · ` +
        `${LINEUP.reduce((n, p) => n + p.models.length, 0)} slot` +
        (kosong.length ? ` · masih kosong: ${kosong.join(", ")}` : "")
    );
    return true;
  } catch (e) {
    console.warn("[lineup] gagal bangun ulang:", e?.message || e);
    return false;
  }
}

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
async function callModel(model, messages, { maxTokens, temperature, timeoutMs = 45_000, onDelta, signal } = {}) {
  const c = clientFor();
  const base = { model, messages, max_tokens: maxTokens };
  const full = { ...base, temperature };
  const opsi = { timeout: timeoutMs, signal };

  const mulai = Date.now();
  let res;

  /* Streaming hanya dipakai kalau ada yang mendengarkan (agent).
   * Chat biasa tetap non-streaming supaya jalur yang sudah stabil
   * tidak ikut berubah. */
  if (onDelta) {
    const alir = { ...full, stream: true };
    if (signal?.aborted) throw new Error("dibatalkan");
    const s = await c.chat.completions.create(alir, opsi);
    let teks = "";
    let namaModel = model;
    for await (const pot of s) {
      if (signal?.aborted) {
        try { s.controller?.abort?.(); } catch {}
        break;
      }
      const d = pot?.choices?.[0]?.delta?.content || "";
      if (d) {
        teks += d;
        onDelta(d);
      }
      if (pot?.model) namaModel = pot.model;
    }
    const jadi = teks.trim();
    if (!jadi) throw new Error("EMPTY_RESPONSE");
    return { text: jadi, latencyMs: Date.now() - mulai, usage: null, model: namaModel };
  }

  try {
    res = await c.chat.completions.create(full, opsi);
  } catch (e) {
    // sebagian model menolak temperature → ulang dengan body minimal
    if (e?.status === 400) {
      res = await c.chat.completions.create(base, opsi);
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
async function runChain({ messages, position, maxTokens, temperature, budgetMs = BUDGET_MS, onDelta, signal }) {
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
      if (signal?.aborted) throw new Error("dibatalkan");
      let out;
      try {
        out = await callModel(entry.model, messages, {
          maxTokens,
          temperature,
          timeoutMs: Math.max(4000, Math.min(30000, sisa() - 1200)),
          onDelta,
          signal,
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
      imbuhSkor(entry.model, +6); // terbukti hidup → naik peringkat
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
      imbuhSkor(
        entry.model,
        status === 404 ? -20 : status === 402 ? -12 : status === 503 ? -8 : status === 429 ? -2 : -6
      );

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

  /* Kalau mayoritas gagal karena 404, lineup-nya memang basi —
   * bangun ulang dari katalog supaya percobaan berikutnya sadar. */
  const nyata0 = dicoba.filter((d) => !/dilewati/i.test(d.status));
  if (nyata0.length && nyata0.filter((d) => /404/.test(d.status)).length >= Math.ceil(nyata0.length / 2)) {
    bangunUlangLineup();
  }

  const err = new Error("SEMUA_MODEL_GAGAL");
  err.dicoba = dicoba;
  err.keyDitolak = Date.now() < providerCooldown.until && /key/i.test(providerCooldown.alasan);
  const nyata = dicoba.filter((d) => !/dilewati/i.test(d.status));
  err.semuaKredit = nyata.length > 0 && nyata.every((d) => /402/.test(d.status));
  err.semuaLimit = !err.semuaKredit && nyata.length > 0 && nyata.every((d) => /429|cooldown|batas waktu|timeout/i.test(d.status));
  err.semua404 = nyata.length > 0 && nyata.every((d) => /404/.test(d.status));
  /* Tidak ada satu pun yang menjawab dengan status HTTP → gateway-nya
   * sendiri tidak bisa dihubungi (belum jalan / alamat salah / DNS). */
  err.semuaKoneksi =
    nyata.length > 0 &&
    nyata.every((d) => !/HTTP \d{3}|404|402|429|\b[45]\d\d\b/.test(d.status));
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
app.use(
  helmet({
    /* UI-nya satu file tanpa CDN — CSP ketat masih aman. 'unsafe-inline'
     * dibutuhkan karena CSS dan JS memang ditulis inline di app.html. */
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        fontSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        /* Izinkan dibingkai oleh diri sendiri dan sandbox preview.
         * Tanpa ini, live preview di lingkungan sandbox tampil kosong. */
        frameAncestors: ["'self'", "https://*.e2b.app"],
        baseUri: ["'self'"],
        formAction: ["'none'"],
        /* JANGAN upgrade-insecure-requests: akses lewat http://IP-LAN
         * (HOST=0.0.0.0) akan dipaksa https dan UI-nya gagal dimuat. */
        upgradeInsecureRequests: null,
      },
    },
    /* X-Frame-Options SAMEORIGIN memblokir iframe preview. CSP di atas
     * sudah mengatur pembingkaian, jadi header lama itu dimatikan. */
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    /* Jangan bocorkan referer ke tautan luar dari halaman lokal. */
    referrerPolicy: { policy: "no-referrer" },
  })
);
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
    tools: ["chat", "calculate", "lineup", "agent"],
    agent: { akar: AKAR_AGENT, izinDefault: "ask", langkahMaks: BATAS_AGENT.langkahMaks },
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

app.get("/api/lineup", async (_req, res) => {
  await pastikanLineupSegar();
  res.json({
    provider: PROVIDER.label,
    providerId: P.id,
    sumber: KATALOG.ids?.length ? "katalog" : "cadangan",
    katalogError: KATALOG.error,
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
/**
 * Pastikan lineup sudah disusun dari katalog nyata.
 * Dipanggil sebelum melayani /api/lineup dan /api/chat: kalau tadi
 * gateway belum siap saat start, sekarang dicoba lagi tanpa perlu
 * restart server.
 */
let sedangMenyusun = null;
async function pastikanLineupSegar() {
  if (KATALOG.ids?.length) return true;
  if (!isConfigured()) return false;
  if (sedangMenyusun) return sedangMenyusun;

  sedangMenyusun = (async () => {
    /* jangan spam gateway: minimal 20 detik antar percobaan */
    if (KATALOG.at && Date.now() - KATALOG.at < 20_000) return false;
    const k = await ambilKatalog({ paksa: true, ttl: 0 });
    if (k.ids?.length) {
      bangunUlangLineup();
      return true;
    }
    return false;
  })().finally(() => {
    sedangMenyusun = null;
  });

  return sedangMenyusun;
}

async function ambilKatalog({ paksa = false, ttl = 5 * 60_000 } = {}) {
  if (!paksa && KATALOG.ids && Date.now() - KATALOG.at < ttl) return KATALOG;

  if (!isConfigured() && !P.bolehTanpaKey) {
    KATALOG.error = "key belum diisi";
    return KATALOG;
  }
  try {
    const r = await clientFor().models.list();
    const ids = (r?.data || []).map((m) => m.id).filter(Boolean).sort();
    if (!ids.length) throw new Error("katalog kosong");
    KATALOG.ids = ids;
    KATALOG.at = Date.now();
    KATALOG.error = null;
  } catch (e) {
    KATALOG.error = e?.status ? `HTTP ${e.status}` : (e?.message || String(e)).slice(0, 120);
    KATALOG.at = Date.now();
  }
  return KATALOG;
}

app.get("/api/models", async (req, res) => {
  const paksa = /^(1|true|yes)$/i.test(String(req.query?.refresh || ""));
  if (!paksa) await pastikanLineupSegar();
  const k = await ambilKatalog({ paksa });

  /* Katalog berhasil dibaca → lineup WAJIB disegarkan. Dulu ini hanya
   * terjadi kalau ?refresh=1, sehingga users yang membuka halaman
   * Katalog masih melihat lineup statis lama. */
  const dibangunUlang = Boolean(k.ids?.length) && bangunUlangLineup();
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
    /* posisi yang sama sekali tidak punya model valid */
    posisiKosong: posisi.filter((p) => p.models.length === 0).map((p) => p.key),
    /* diagnostik: apakah lineup sudah disusun dari katalog nyata? */
    sumber: KATALOG.ids?.length ? "katalog" : "cadangan",
    dibangunUlang,
    katalogDiambil: KATALOG.at ? new Date(KATALOG.at).toISOString() : null,
    katalogError: KATALOG.error,
    skor: Object.fromEntries([...skorModel.entries()].filter(([, v]) => v !== 0)),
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
    await pastikanLineupSegar();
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
    if (err?.semuaKoneksi) {
      const pesanGateway =
        P.lokal || P.id === "freellmapi"
          ? `freeLLMAPI belum jalan. Buka sesi Termux lain lalu:\n` +
            `  cd ~/freellmapi && npm run dev -w server\n` +
            `Tunggu sampai muncul "listening", lalu kirim ulang.`
          : `Server ${P.label} tidak bisa dihubungi. Cek koneksi internet, ` +
            `atau alamat di ${P.env.replace(/_API_KEY$|_KEY$/, "_BASE_URL")}.`;
      return res.status(503).json({
        error: `Tidak bisa menghubungi ${P.label} (${P.baseURL}).\n${pesanGateway}`,
        provider: P.id,
        baseURL: P.baseURL,
        attempts: err.dicoba.length,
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

/* ============================================================
 * 9. AGENT — loop alat di mesin sendiri
 *
 * Alurnya:
 *   POST /api/agent          → tugas masuk, server balas NDJSON per baris
 *   POST /api/agent/izin     → kamu menyetujui/menolak satu aksi
 *   GET  /api/agent/info     → folder kerja + batasnya (dipakai UI)
 *
 * Tidak ada koneksi luar: alatnya cuma file, cari, shell lokal.
 * ============================================================ */

/* Sesi aktif: id → { akar, izin, tunggu, tolak, dibuat } */
const sesiAgent = new Map();
const SESI_TTL = 10 * 60_000;

function idSesi() {
  return "ag_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/* Buang sesi yang sudah lama menganggur supaya tidak menumpuk. */
setInterval(() => {
  const kini = Date.now();
  for (const [id, s] of sesiAgent) {
    /* sesi yang sudah selesai TETAP disimpan supaya tombol "Batalkan
     * semua perubahan" masih bisa dipakai setelah agent berhenti.
     * Dulu sesi langsung dihapus, jadi undo selalu gagal. */
    if (kini - (s.selesaiPada || s.dibuat) > SESI_TTL) sesiAgent.delete(id);
  }
}, 60_000).unref?.();

app.get("/api/agent/info", (_req, res) => {
  let berkas = [];
  try {
    berkas = surveiProyek(AKAR_AGENT);
  } catch {}
  res.json({
    akar: AKAR_AGENT,
    file: berkas.length,
    byte: berkas.reduce((n, f) => n + f.bytes, 0),
    batas: {
      langkah: BATAS_AGENT.langkahMaks,
      bacaByte: BATAS_AGENT.isiFileMaks,
      tulisByte: BATAS_AGENT.tulisMaks,
      keluaranPerintah: BATAS_AGENT.keluaranMaks,
    },
    alat: ["baca", "cari", "daftar", "tulis", "ubah", "jalan", "selesai"],
    /* jujur ke UI: apa yang TIDAK bisa dilakukan agent */
    tidakBisa: [
      "keluar dari folder kerja",
      "membaca .env / kunci privat / .git",
      "menyambung ke Notion, Dropbox, GitHub, dsb.",
      "menulis ke /tmp",
    ],
  });
});

/* Panggil model untuk satu langkah agent — memakai rantai posisi "tangan"
 * supaya tetap jalan walau model pertama mati. */
async function panggilAgent(messages, { maxTokens = 3000, onDelta, signal } = {}) {
  const posisi = posisiByKey("tangan") || posisiByKey("otak") || posisiByKey("kapten");
  const hasil = await runChain({
    messages,
    position: posisi,
    maxTokens,
    temperature: 0.1,
    budgetMs: Math.max(BUDGET_MS, 45_000),
    onDelta,
    signal,
  });
  return { text: hasil.answer, model: hasil.model, latencyMs: hasil.latencyMs };
}

app.post("/api/agent", async (req, res) => {
  if (!isConfigured()) {
    return res.status(503).json({
      error: `Key ${PROVIDER.label} belum diisi — agent butuh model untuk berpikir.`,
      env: PROVIDER.env,
    });
  }

  const tugas = String(req.body?.tugas || "").trim();
  if (!tugas) return res.status(400).json({ error: "Tugas kosong." });
  if (tugas.length > 8000) return res.status(400).json({ error: "Tugas terlalu panjang (maks 8000 karakter)." });

  const izin = ["auto", "ask", "baca"].includes(String(req.body?.izin)) ? String(req.body.izin) : "ask";
  const maksLangkah = Math.min(Number(req.body?.maksLangkah) || 8, BATAS_AGENT.langkahMaks);
  const id = idSesi();

  const sesi = { izin, dibuat: Date.now(), tunggu: null, hasilIzin: null, snapshot: new Map() };
  sesiAgent.set(id, sesi);

  /* NDJSON: satu peristiwa per baris, jadi UI bisa menampilkan langkah
   * demi langkah tanpa websocket. */
  res.status(200);
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  let hidup = true;
  req.on("close", () => {
    hidup = false;
    /* pengguna menutup tab / menekan hentikan → batalkan sesi & izin */
    if (sesi.tunggu) {
      sesi.tunggu({ setuju: false, oleh: "klien", alasan: "koneksi ditutup" });
      sesi.tunggu = null;
    }
  });

  const kirim = (ev) => {
    if (!hidup) return;
    try {
      res.write(JSON.stringify({ ...ev, sesi: id }) + "\n");
    } catch {
      hidup = false;
    }
  };

  const tanyaIzin = (permintaan) =>
    new Promise((resolve) => {
      if (!hidup) return resolve({ setuju: false, oleh: "sistem", alasan: "koneksi tertutup" });
      const penampung = {
        id: Math.random().toString(36).slice(2, 8),
        ...permintaan,
      };
      sesi.hasilIzin = null;
      sesi.tunggu = (jawab) => {
        sesi.tunggu = null;
        sesi.hasilIzin = jawab;
        resolve(jawab);
      };
      kirim({ type: "izin", permintaan: penampung });

      /* jangan menggantung selamanya kalau pengguna meninggalkan halaman */
      setTimeout(() => {
        if (sesi.tunggu) {
          sesi.tunggu({ setuju: false, oleh: "waktu", alasan: "tidak ada jawaban dalam 2 menit" });
        }
      }, BATAS_AGENT.izinTungguMs);
    });

  kirim({ type: "mulai", akar: AKAR_AGENT, izin, maksLangkah, tugas });

  try {
    const kendali = new AbortController();
    const signal = {
      get aborted() { return !hidup || kendali.signal.aborted; },
      addEventListener: (n, f, opt) => kendali.signal.addEventListener(n, f, opt),
      removeEventListener: (n, f) => kendali.signal.removeEventListener(n, f),
    };
    req.on("close", () => kendali.abort());

    const hasil = await jalankanAgent({
      tugas,
      akar: AKAR_AGENT,
      izin,
      maksLangkah,
      panggil: (m, o) => panggilAgent(m, o),
      kirim,
      tanyaIzin,
      signal,
    });

    /* Simpan isi file SEBELUM diubah, supaya /api/agent/undo bisa
     * mengembalikan semuanya dalam satu klik. */
    for (const [rel, isi] of hasil?.checkpointMap || []) sesi.snapshot.set(rel, isi);
    sesi.berubah = hasil?.berubah || [];

    /* checkpointMap berisi seluruh isi file lama — jangan pernah
     * dikirim ke browser. Buang sebelum broadcast. */
    const { checkpointMap, ...aman } = hasil || {};
    kirim({ type: "akhir", ...aman, bisaUndo: sesi.snapshot.size > 0 });
  } catch (e) {
    console.error("[agent] gagal:", e?.message || e);
    kirim({ type: "galat", pesan: e?.message || String(e) });
  } finally {
    /* JANGAN dihapus: penyapu TTL yang membuangnya nanti. Tanpa ini,
     * tombol Batalkan selalu menjawab "tidak ada perubahan". */
    sesi.selesaiPada = Date.now();
    if (hidup) res.end();
  }
});

/* Undo: kembalikan semua file yang diubah agent pada sesi terakhir,
 * atau hapus file yang dia baru buat. Tidak ada yang hilang diam-diam:
 * file yang dikembalikan tetap bisa dilihat daftarnya. */
app.post("/api/agent/undo", (req, res) => {
  const id = String(req.body?.sesi || "");

  /* sesi terakhir yang punya perubahan, kalau id tidak dikirim */
  let sesi = id ? sesiAgent.get(id) : null;
  if (!sesi || !sesi.snapshot?.size) {
    /* ambil sesi terbaru yang masih menyimpan perubahan */
    let terbaru = 0;
    for (const [, s] of sesiAgent) {
      if (!s.snapshot?.size) continue;
      const t = s.selesaiPada || s.dibuat;
      if (t > terbaru) { terbaru = t; sesi = s; }
    }
  }
  if (!sesi || !sesi.snapshot?.size) {
    return res.status(409).json({ error: "Tidak ada perubahan yang bisa dibatalkan." });
  }

  const kembali = [];
  const dihapus = [];
  const gagal = [];

  for (const [rel, isiLama] of sesi.snapshot) {
    try {
      const penuh = path.resolve(AKAR_AGENT, rel);
      const relCek = path.relative(AKAR_AGENT, penuh);
      if (relCek.startsWith("..") || path.isAbsolute(relCek)) throw new Error("di luar folder kerja");
      if (isiLama === null) {
        if (fs.existsSync(penuh)) fs.unlinkSync(penuh);
        dihapus.push(rel);
      } else {
        fs.mkdirSync(path.dirname(penuh), { recursive: true });
        fs.writeFileSync(penuh, isiLama, "utf8");
        kembali.push(rel);
      }
    } catch (e) {
      gagal.push({ path: rel, error: e?.message || String(e) });
    }
  }

  /* Simpan id sesi supaya bisa dibatalkan berulang kali kalau perlu,
   * lalu kosongkan snapshot agar tidak balik lagi tanpa diminta. */
  const cadangan = new Map(sesi.snapshot);
  sesi.snapshot.clear();
  sesi.undoTerakhir = cadangan;
  res.json({ ok: true, sesi: id || null, dikembalikan: kembali, dihapus, gagal });
});

app.post("/api/agent/izin", (req, res) => {
  const id = String(req.body?.sesi || "");
  const setuju = req.body?.setuju === true;
  const sesi = sesiAgent.get(id);
  if (!sesi || !sesi.tunggu) {
    return res.status(409).json({ error: "Tidak ada permintaan izin yang menunggu." });
  }
  sesi.tunggu({
    setuju,
    oleh: "pengguna",
    alasan: setuju ? "" : String(req.body?.alasan || "ditolak dari UI").slice(0, 200),
  });
  res.json({ ok: true, setuju });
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
/* /agent memakai UI yang sama; tab Agent dibuka lewat hash. */
app.get("/agent", kirimHalaman);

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

  /* Baca katalog di latar. Kalau gateway belum siap (mis. freeLLMAPI
   * belum dinyalakan), server tetap hidup dengan lineup statis dan
   * mencoba lagi beberapa kali. */
  if (siap) {
    let sisaCoba = 4;
    const cobaKatalog = async (jeda) => {
      const k = await ambilKatalog({ paksa: true, ttl: 0 });
      if (k.ids?.length) {
        bangunUlangLineup();
        return;
      }
      if (--sisaCoba > 0) {
        console.log(`[katalog] belum bisa dibaca (${k.error}) — coba lagi ${Math.round(jeda / 1000)}s`);
        setTimeout(() => cobaKatalog(jeda * 2), jeda);
      } else {
        console.log(`[katalog] menyerah (${k.error}). Lineup statis dipakai; /api/models?refresh=1 untuk coba lagi.`);
      }
    };
    setTimeout(() => cobaKatalog(3000), 800);
  }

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
  console.log(
    `Agent: aktif · folder kerja ${AKAR_AGENT} (izin default: tanya dulu)\n` +
      `        ${surveiProyek(AKAR_AGENT).length} file terlihat · tidak ada akses ke .env`
  );
  console.log("Berhenti: Ctrl+C");
  if (BUKA_BROWSER) bukaBrowser(lokal);
});
