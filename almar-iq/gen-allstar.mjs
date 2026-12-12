/**
 * Generate allstar.html dari LINEUP di server.js.
 * Jalankan:  node gen-allstar.mjs
 *
 * Tujuan: halaman ringkasan 11 posisi selalu sinkron dengan lineup asli.
 * Kalau kamu mengubah LINEUP di server.js, jalankan skrip ini lagi.
 */
import fs from "node:fs";

const src = fs.readFileSync("server.js", "utf8");
const ambil = (nama) => {
  const i = src.indexOf(`const ${nama} = `);
  if (i < 0) throw new Error(`${nama} tidak ditemukan di server.js`);
  const start = src.indexOf("[", i);
  let depth = 0;
  for (let j = start; j < src.length; j++) {
    if (src[j] === "[") depth++;
    else if (src[j] === "]") {
      depth--;
      if (depth === 0) return src.slice(start, j + 1);
    }
  }
  throw new Error(`${nama} tidak tertutup`);
};

const M = (model, note) => ({ model, note });
const LINEUP = new Function("M", `return ${ambil("LINEUP")};`)(M);
const GRATIS = new Set(
  [...ambil("GRATIS")].length
    ? new Function(`return ${ambil("GRATIS").replace(/^\[/, "[").replace(/\]$/, "]")};`)()
    : []
);

const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const isGratis = (m) => GRATIS.has(String(m).replace(/:free$/, ""));

const kartu = LINEUP.map((p, i) => {
  const li = p.models
    .map((m, j) => {
      const rank = j + 1;
      const kelas = rank === 1 ? "r1" : rank <= 3 ? "r2" : rank >= p.models.length ? "r10" : "";
      const tag = isGratis(m.model)
        ? `<span class="tag a-nokey">🆓 $0</span>`
        : `<span class="tag a-key">💸 kredit</span>`;
      return `      <li class="${kelas}">
        <span class="rk">${rank}</span>
        <span class="mn"><b>${esc(m.model)}</b><span class="prov">${esc(m.note || "")}</span></span>
        <span class="tags">${tag}</span>
      </li>`;
    })
    .join("\n");
  const gratis = p.models.filter((m) => isGratis(m.model)).length;
  return `  <div class="card">
    <div class="ch">
      <span class="no">${String(i + 1).padStart(2, "0")}</span>
      <span class="lbl">${esc(p.label)}</span>
      <span class="cnt">${p.models.length} model · ${gratis} gratis</span>
    </div>
    <p class="als">${esc(p.alasan || "")}</p>
    <ol class="rantai">
${li}
    </ol>
  </div>`;
});

const total = LINEUP.reduce((n, p) => n + p.models.length, 0);
const totalGratis = LINEUP.reduce((n, p) => n + p.models.filter((m) => isGratis(m.model)).length, 0);

const html = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ALL-STAR v4 — 11 Posisi · Satu Key</title>
<style>
 :root{--bg:#0b1020;--card:#141a2e;--line:#26304f;--tx:#e8ecf7;--mut:#96a0bd;
   --gold:#ffd76a;--grn:#5ef0a0;--vio:#c9a6ff}
 *{box-sizing:border-box}
 body{margin:0;background:radial-gradient(1100px 460px at 50% -180px,#1a2340,transparent),
  linear-gradient(180deg,#080c18,#0b1020 45%);color:var(--tx);
  font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
 .wrap{max-width:1320px;margin:0 auto;padding:34px 20px 70px}
 .top{text-align:center;margin-bottom:10px}
 .kick{font-size:12.5px;letter-spacing:.42em;color:var(--gold);font-weight:700;text-transform:uppercase}
 h1{font-size:37px;line-height:1.1;margin:8px 0 10px;
  background:linear-gradient(92deg,#fff,#ffd76a 40%,#8fb8ff 95%);-webkit-background-clip:text;background-clip:text;color:transparent}
 .lead{color:var(--mut);max-width:900px;margin:0 auto}
 .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:24px 0 6px}
 .kpi{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;text-align:center}
 .kpi .big{font-size:25px;font-weight:800;color:var(--gold);line-height:1.1}
 .kpi.g .big{color:var(--grn)} .kpi.b .big{color:#6cc4ff}
 .kpi .lbl{color:var(--mut);font-size:12.5px;margin-top:4px}
 .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(430px,1fr));gap:15px;margin-top:26px}
 .card{background:linear-gradient(180deg,#161d33,#131a2d);border:1px solid var(--line);border-radius:16px;
  padding:13px 15px 10px;position:relative;overflow:hidden}
 .card:before{content:"";position:absolute;inset:0 0 auto;height:3px;
  background:linear-gradient(90deg,var(--gold),#8fb8ff,transparent)}
 .ch{display:flex;align-items:center;gap:9px;margin-bottom:4px}
 .no{background:#1b2340;border:1px solid var(--line);border-radius:7px;font-size:11.5px;color:var(--mut);padding:1px 7px;font-weight:700}
 .lbl{font-weight:700;font-size:15.5px;flex:1}
 .cnt{font-size:11px;color:var(--mut);border:1px solid var(--line);border-radius:999px;padding:1px 9px;white-space:nowrap}
 .als{margin:0 0 9px;color:#c3cde8;font-size:12.5px}
 ol.rantai{list-style:none;margin:0;padding:0}
 ol.rantai li{display:flex;align-items:center;gap:8px;background:#0f1526;border:1px solid #1f2740;
  border-radius:10px;padding:6px 9px;margin:4px 0;font-size:12.5px}
 ol.rantai li.r1{border-color:#6d5a1e;background:linear-gradient(90deg,#1d1a0f,#0f1526)}
 ol.rantai li.r2{border-color:#24405f}
 ol.rantai li.r10{border-style:dashed;border-color:#3a3350}
 .rk{width:21px;height:21px;flex:0 0 21px;border-radius:50%;background:#1b2340;border:1px solid var(--line);
  display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:800;color:#c3cde8}
 li.r1 .rk{background:#3a2f0d;border-color:#8a6d1c;color:var(--gold)}
 .mn{flex:1;min-width:0;display:flex;flex-direction:column}
 .mn b{font-family:ui-monospace,Menlo,monospace;font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .prov{color:#7d88a8;font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .tags{display:flex;gap:4px;flex-wrap:nowrap}
 .tag{border-radius:6px;padding:1px 6px;font-size:10px;border:1px solid;white-space:nowrap}
 .a-nokey{background:#123b26;color:var(--grn);border-color:#1f6b45}
 .a-key{background:#2b2314;color:#ffd968;border-color:#6d6320}
 code{background:#1b2340;padding:1px 6px;border-radius:5px;font:12.5px ui-monospace,Menlo,monospace}
 .box{background:#0f1a2c;border:1px solid #28486e;border-left:4px solid #4d8ff0;border-radius:10px;
  padding:13px 16px;margin:22px 0;font-size:13.5px;color:#cfe0ff}
 .foot{color:#7d88a8;font-size:12.5px;margin-top:30px;border-top:1px solid var(--line);padding-top:14px}
 a{color:#7fb0ff}
</style></head><body><div class="wrap">
<div class="top">
 <div class="kick">All-Star Lineup · v4</div>
 <h1>11 Posisi · Satu Key</h1>
 <p class="lead">Semua model di halaman ini keluar dari <b>satu provider</b>:
 <b>Experiential Labs</b> (<code>api.experientiallabs.ai/v1</code>) dengan satu API key
 <code>xpl_...</code>. Nomor 1 = pilihan utama, nomor terakhir = cadangan paling akhir.
 Tanda 🆓 berarti berbiaya $0 di free tier.</p>
</div>
<div class="kpis">
 <div class="kpi"><div class="big">1</div><div class="lbl">API key</div></div>
 <div class="kpi"><div class="big">${LINEUP.length}</div><div class="lbl">posisi</div></div>
 <div class="kpi g"><div class="big">${total}</div><div class="lbl">slot model</div></div>
 <div class="kpi g"><div class="big">${totalGratis}</div><div class="lbl">slot gratis</div></div>
</div>
<div class="box">
 <b>Cara pakai:</b> satu key dari
 <a href="https://platform.experientiallabs.ai/settings/api-keys">platform.experientiallabs.ai</a>
 → isi <code>EXPERIENTIAL_API_KEY=xpl_...</code> di file <code>.env</code> → <code>npm start</code>.
 Kalau antrean habis, server pindah model otomatis tanpa error ke pengguna.
</div>
<div class="grid">
${kartu.join("\n")}
</div>
<div class="foot">
 Dihasilkan otomatis dari <code>LINEUP</code> di <code>server.js</code> oleh <code>gen-allstar.mjs</code>.
 Kalau lineup diubah, jalankan <code>node gen-allstar.mjs</code> lagi.
</div>
</div></body></html>
`;

fs.writeFileSync("allstar.html", html);
console.log(`allstar.html ditulis: ${LINEUP.length} posisi · ${total} slot · ${totalGratis} gratis`);
