/**
 * ALMAR IQ — pemeriksa API key
 * ------------------------------------------------------------------
 * Cek satu-satu provider mana yang key-nya sudah benar dan masih hidup.
 * Jalankan:  node check-keys.js
 *
 * Cara kerjanya: setiap provider dikirim SATU permintaan kecil
 * ("balas: ok") memakai model yang benar-benar dipakai di lineup.
 * Hasilnya: ✅ hidup · ❌ key salah/ditolak · ⏭️ belum diisi · 🔒 non-komersial
 *
 * File ini tidak mengubah apa pun. Aman dijalankan berkali-kali.
 */
import OpenAI from "openai";
import fs from "node:fs";

/* ---------- 1. baca .env sederhana (tanpa dependency tambahan) ---------- */
function bacaEnv(path = ".env") {
  const hasil = {};
  if (!fs.existsSync(path)) return hasil;
  for (const baris of fs.readFileSync(path, "utf8").split("\n")) {
    const t = baris.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 0) continue;
    let nilai = t.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    if (nilai === "") continue;
    hasil[t.slice(0, i).trim()] = nilai;
  }
  return hasil;
}
const envFile = bacaEnv();
const env = (nama) => (process.env[nama] || envFile[nama] || "").trim();

/* ---------- 2. daftar provider + model uji (sama dengan lineup) ---------- */
const UJI = [
  { id: "experiential", label: "Experiential Labs", baseURL: "https://api.experientiallabs.ai/v1",
    env: "EXPERIENTIAL_API_KEY", envAlt: ["EXPLABS_API_KEY"],
    model: "deepseek-v4.1-flash", cadangan: ["gpt-6-luna", "claude-haiku-5.5"],
    daftar: "platform.experientiallabs.ai/access" },
  { id: "kilo", label: "Kilo Code", baseURL: "https://api.kilo.ai/api/gateway/v1", keyless: true,
    model: "cohere/north-mini-code:free", reasoning: true, daftar: "api.kilo.ai" },
  { id: "ovh", label: "OVHcloud", baseURL: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1", keyless: true,
    model: "Qwen3.5-397B-A17B", jeda: 31000, daftar: "kepler.ai.cloud.ovh.net" },
  { id: "gemini", label: "Google Gemini", baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    env: "GEMINI_API_KEY", model: "gemini-3.7-flash", daftar: "aistudio.google.com/app/apikey" },
  { id: "nvidia", label: "NVIDIA NIM", baseURL: "https://integrate.api.nvidia.com/v1",
    env: "NVIDIA_API_KEY", model: "nvidia/nemotron-3-ultra-550b-a55b", daftar: "build.nvidia.com" },
  { id: "groq", label: "Groq", baseURL: "https://api.groq.com/openai/v1",
    env: "GROQ_API_KEY", model: "groq/compound", daftar: "console.groq.com/keys" },
  { id: "mistral", label: "Mistral AI", baseURL: "https://api.mistral.ai/v1",
    env: "MISTRAL_API_KEY", model: "mistral-large-2512", daftar: "console.mistral.ai/api-keys" },
  { id: "zai", label: "Z AI (GLM)", baseURL: "https://api.z.ai/api/paas/v4",
    env: "ZAI_API_KEY", model: "glm-4.7-flash", daftar: "z.ai/manage-apikey/apikey-list" },
  { id: "ollama", label: "Ollama Cloud", baseURL: "https://ollama.com/v1",
    env: "OLLAMA_API_KEY", model: "qwen3.5:397b", daftar: "ollama.com/settings/keys" },
  { id: "openrouter", label: "OpenRouter", baseURL: "https://openrouter.ai/api/v1",
    env: "OPENROUTER_API_KEY", model: "nvidia/nemotron-nano-12b-v2-vl:free", reasoning: true,
    daftar: "openrouter.ai/keys" },
  { id: "siliconflow", label: "SiliconFlow", baseURL: "https://api.siliconflow.cn/v1",
    env: "SILICONFLOW_API_KEY", model: "Qwen/Qwen3-8B", daftar: "cloud.siliconflow.cn" },
  { id: "cloudflare", label: "Cloudflare Workers AI",
    baseURL: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    env: "CLOUDFLARE_API_TOKEN", envExtra: "CLOUDFLARE_ACCOUNT_ID",
    model: "@cf/zai-org/glm-4.7-flash", daftar: "dash.cloudflare.com" },
  { id: "modelscope", label: "ModelScope", baseURL: "https://api-inference.modelscope.cn/v1",
    env: "MODELSCOPE_API_KEY", model: "Qwen/Qwen3.5-35B-A3B", daftar: "modelscope.cn" },
  { id: "aion", label: "Aion Labs", baseURL: "https://api.aionlabs.ai/v1",
    env: "AION_API_KEY", model: "aion-labs/aion-3.0", daftar: "aionlabs.ai" },
  { id: "hf", label: "Hugging Face", baseURL: "https://router.huggingface.co/v1",
    env: "HF_TOKEN", model: "microsoft/phi-4", daftar: "huggingface.co/settings/tokens" },
  { id: "cohere", label: "Cohere ⚠️ non-komersial", baseURL: "https://api.cohere.ai/compatibility/v1",
    env: "COHERE_API_KEY", model: "command-a-plus-05-2026", daftar: "dashboard.cohere.com" },
  { id: "openai", label: "OpenAI (berbayar)", baseURL: "https://api.openai.com/v1",
    env: "OPENAI_API_KEY", model: "gpt-5-mini", daftar: "platform.openai.com" },
];

/* ---------- 2b. key provider (utama, lalu alias) ---------- */
function keyOf(p) {
  const utama = env(p.env);
  if (utama) return utama;
  for (const alt of p.envAlt || []) {
    const v = env(alt);
    if (v) return v;
  }
  return "";
}

/* ---------- 3. tes satu provider ---------- */
async function tes(p) {
  if (!p.keyless) {
    if (p.envExtra && !env(p.envExtra)) return { status: "⏭️", pesan: `butuh ${p.env} + ${p.envExtra}` };
    if (!keyOf(p)) return { status: "⏭️", pesan: "belum diisi di .env" };
  }
  let baseURL = p.baseURL;
  if (p.envExtra) baseURL = baseURL.replace("{account_id}", env(p.envExtra));

  const opts = { baseURL, timeout: 60_000, maxRetries: 0 };
  if (p.keyless) {
    opts.apiKey = "keyless";
    opts.defaultHeaders = { Authorization: null };   // Kilo/OVH menolak Bearer palsu
  } else {
    opts.apiKey = keyOf(p);
  }
  if (p.id === "openrouter") opts.defaultHeaders = { "X-Title": "ALMAR IQ" };

  const client = new OpenAI(opts);
  const penuh = {
    model: p.model,
    messages: [{ role: "user", content: "balas satu kata: siap" }],
    max_tokens: 300, temperature: 0.2,
  };
  if (p.reasoning) penuh.reasoning = { exclude: true };

  const mulai = Date.now();
  try {
    let r;
    try {
      r = await client.chat.completions.create(penuh);
    } catch (e) {
      if (e?.status === 400) {
        r = await client.chat.completions.create({ model: p.model, messages: penuh.messages, max_tokens: 300 });
      } else if (e?.status === 404 && p.cadangan?.length) {
        // slug model berubah di katalog gateway → coba slug cadangan
        r = null;
        for (const model of p.cadangan) {
          try {
            r = await client.chat.completions.create({ model, messages: penuh.messages, max_tokens: 300 });
            if (r) { p.model = model; break; }
          } catch { /* lanjut ke cadangan berikutnya */ }
        }
        if (!r) throw e;
      } else throw e;
    }
    const teks = (r?.choices?.[0]?.message?.content || "").trim();
    if (!teks) return { status: "⚠️", pesan: "HTTP 200 tapi jawaban kosong", ms: Date.now() - mulai };
    return { status: "✅", pesan: teks.slice(0, 28), ms: Date.now() - mulai };
  } catch (e) {
    const s = e?.status;
    const asli = (e?.message || String(e));
    let sebab = asli.slice(0, 78);
    if (s === 401 || s === 403) sebab = "key salah / ditolak (401)";
    else if (s === 400) sebab = "ditolak (400) — biasanya key salah atau model tidak tersedia";
    else if (s === 404) sebab = "model atau URL tidak ditemukan (404)";
    else if (s === 429) return { status: "⚠️", pesan: "limit sesaat (429) · key VALID", ms: Date.now() - mulai };
    else if (s === 402) sebab = "kredit habis (402)";
    else if (s === 410) sebab = "endpoint dimatikan (410)";
    if (p.envExtra && (s === 404 || s === 400)) sebab += " · cek juga " + p.envExtra;
    return { status: "❌", pesan: sebab, ms: Date.now() - mulai };
  }
}

/* ---------- 4. jalan ---------- */
console.log("\n  MEMERIKSA API KEY — ALMAR IQ");
console.log("  " + "─".repeat(72));
if (!Object.keys(envFile).length) console.log("  (tidak ada file .env — saya baca dari environment saja)");

const hasil = [];
for (const p of UJI) {
  process.stdout.write(`  ${p.label.padEnd(26)}`);
  const r = await tes(p);
  hasil.push({ ...p, ...r });
  const waktu = r.ms !== undefined ? `${(r.ms / 1000).toFixed(1)}s` : "";
  console.log(`${r.status}  ${waktu.padStart(6)}  ${r.pesan}`);
}

const hidup = hasil.filter(h => h.status === "✅");
const adaKey = hasil.filter(h => h.status !== "⏭️");
console.log("  " + "─".repeat(72));
console.log(`  ✅ ${hidup.length}/${hasil.length} provider hidup` +
  (hidup.length ? ` → ${hidup.map(h => h.label.split(" ")[0]).join(", ")}` : ""));
if (hasil.some(h => h.status === "⏭️"))
  console.log(`  ⏭️  ${hasil.filter(h => h.status === "⏭️").length} provider belum ada key (server tetap jalan, slot ini cuma dilewati)`);
console.log(`  Cara isi: buka .env, tempel key di baris yang cocok, lalu jalankan ulang perintah ini.\n`);

if (adaKey.length && hidup.length === 0) process.exitCode = 1;
