#!/data/data/com.termux/files/usr/bin/bash
# ============================================================================
#  fix-termux.sh — perbaiki Termux yang "setengah ter-update"
# ----------------------------------------------------------------------------
#  Gejala yang ditangani:
#    CANNOT LINK EXECUTABLE "curl": cannot locate symbol "SSL_set_quic_..."
#    ... atau simbol apa pun yang hilang dari libcurl.
#
#  Kenapa perlu skrip sendiri: `pkg` memakai curl, jadi begitu curl rusak,
#  perintah yang seharusnya memperbaiki ikut mati. Skrip ini memakai apt
#  (GnuTLS) dan wget (tanpa libcurl), jadi tetap bisa jalan.
#
#  Pakai:
#    bash fix-termux.sh            # diagnosa + perbaiki
#    bash fix-termux.sh --cek      # diagnosa saja, tidak mengubah apa pun
#
#  Tidak menyentuh file pribadi, tidak menghapus apa pun selain cache apt.
# ============================================================================

set -u

# PREFIX hanya ada di Termux. Di Linux biasa pakai /usr supaya skrip tetap bisa
# dipakai untuk diagnosa tanpa meledak.
PREFIX="${PREFIX:-/usr}"

HANYA_CEK=0
[ "${1:-}" = "--cek" ] && HANYA_CEK=1

if [ -t 1 ]; then
  H=$'\033[1m'; OK=$'\033[32m'; ERR=$'\033[31m'; WARN=$'\033[33m'; DIM=$'\033[2m'; N=$'\033[0m'
else
  H=""; OK=""; ERR=""; WARN=""; DIM=""; N=""
fi

ok()   { printf "  %s✓%s %s\n" "$OK" "$N" "$1"; }
err()  { printf "  %s✗%s %s\n" "$ERR" "$N" "$1"; }
warn() { printf "  %s!%s %s\n" "$WARN" "$N" "$1"; }
info() { printf "  %s%s%s\n" "$DIM" "$1" "$N"; }
judul(){ printf "\n%s%s%s\n" "$H" "$1" "$N"; }

aptget() {
  if command -v apt-get >/dev/null 2>&1; then
    apt-get -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"
  else
    apt -y "$@"
  fi
}

curl_hidup() { command -v curl >/dev/null 2>&1 && curl --version >/dev/null 2>&1; }

printf "\n%s╔══════════════════════════════════════════════╗%s\n" "$H" "$N"
printf "%s║   Perbaikan Termux — diagnosa & repair       ║%s\n" "$H" "$N"
printf "%s╚══════════════════════════════════════════════╝%s\n" "$H" "$N"

# ============================================================================
judul "[1] Diagnosa"
# ============================================================================

if [ -n "${TERMUX_VERSION:-}" ] || [ -d "/data/data/com.termux" ]; then
  ok "Termux ${TERMUX_VERSION:-terdeteksi}"
else
  warn "Ini bukan Termux — skrip tetap jalan untuk diagnosa, tapi perbaikan dilewati"
fi

info "Arsitektur : $(uname -m)"
info "Android    : $(getprop ro.build.version.release 2>/dev/null || echo '?')"
info "PREFIX     : $PREFIX"

printf "\n"
if curl_hidup; then
  ok "curl HIDUP — $(curl --version 2>/dev/null | head -1)"
  CURL_RUSAK=0
else
  err "curl RUSAK"
  if command -v curl >/dev/null 2>&1; then
    info "Pesan: $(curl --version 2>&1 | head -2 | tr '\n' ' ')"
  else
    info "curl tidak terpasang sama sekali"
  fi
  CURL_RUSAK=1
fi

printf "\n  %sVersi paket terkait:%s\n" "$H" "$N"
for p in openssl libcurl libngtcp2 libssh2 libssl c-ares; do
  v=$(dpkg-query -W -f='${Version}' "$p" 2>/dev/null || true)
  if [ -n "$v" ]; then
    printf "    %-12s %s\n" "$p" "$v"
  else
    printf "    %-12s %s\n" "$p" "${DIM}(tidak terpasang)${N}"
  fi
done

printf "\n  %sSumber repo (mirror):%s\n" "$H" "$N"
if [ -r "$PREFIX/etc/apt/sources.list" ]; then
  sed 's/^/    /' "$PREFIX/etc/apt/sources.list"
else
  warn "sources.list tidak terbaca — mirror mungkin belum diset"
fi

printf "\n  %sPaket yang bisa di-upgrade:%s\n" "$H" "$N"
UP=$(apt list --upgradable 2>/dev/null | grep -v '^Listing' | grep -c . || true)
if [ "${UP:-0}" -eq 0 ]; then
  info "    0 paket (ini penyebab masalahnya — lihat analisa di bawah)"
else
  info "    $UP paket"
  apt list --upgradable 2>/dev/null | grep -v '^Listing' | head -8 | sed 's/^/    /'
fi

# ============================================================================
judul "[2] Analisa"
# ============================================================================

if [ "$CURL_RUSAK" -eq 0 ]; then
  ok "curl sehat. Tidak ada yang perlu diperbaiki."
  info "Kalau aplikasi lain masih error simbol, jalankan: apt full-upgrade -y"
  printf "\n"
  exit 0
fi

if [ "${UP:-0}" -eq 0 ]; then
  warn "apt bilang tidak ada paket baru, TAPI curl tetap rusak."
  info "Artinya: mirror lu BASI. Index paket menunjuk ke versi lama,"
  info "sementara libcurl yang terpasang sudah minta OpenSSL lebih baru."
  info "Perbaikannya: ganti mirror ke server resmi, lalu paksa unduh ulang."
  MODE="mirror-basi"
else
  info "Ada $UP paket tertunda — kemungkinan cukup full-upgrade."
  MODE="upgrade-tertunda"
fi

if [ "$HANYA_CEK" -eq 1 ]; then
  printf "\n%s  Mode --cek: tidak ada yang diubah.%s\n\n" "$DIM" "$N"
  exit 1
fi

# ============================================================================
judul "[3] Memperbaiki"
# ============================================================================

# Jangan pakai /tmp — di sebagian Termux folder itu tidak ada.
LOG="${TMPDIR:-$HOME}/fix-termux.log"
mkdir -p "$(dirname "$LOG")" 2>/dev/null || LOG="$HOME/fix-termux.log"
: > "$LOG"

# a. selesaikan dpkg yang terputus
if dpkg --audit 2>/dev/null | grep -qi 'interrupt\|not.*configur'; then
  info "dpkg terputus — menjalankan dpkg --configure -a"
  dpkg --configure -a >>"$LOG" 2>&1 || true
fi

if [ "$MODE" = "mirror-basi" ]; then
  # b. ganti ke mirror resmi
  MIRROR="${PREFIX}/etc/apt/sources.list"
  if ! grep -q 'packages.termux.dev/apt/termux-main' "$MIRROR" 2>/dev/null; then
    info "Mengganti mirror ke packages.termux.dev (resmi)"
    cp "$MIRROR" "${MIRROR}.almar-backup" 2>/dev/null || true
    echo "deb https://packages.termux.dev/apt/termux-main stable main" > "$MIRROR"
    ok "Mirror diganti (cadangan: sources.list.almar-backup)"
  else
    info "Mirror sudah resmi"
  fi

  info "Membersihkan cache index lama…"
  aptget clean >>"$LOG" 2>&1 || true
fi

# c. segarkan index (apt pakai GnuTLS, tidak tersandung libcurl)
info "apt update …"
if ! aptget update >>"$LOG" 2>&1; then
  warn "apt update gagal — coba mirror alternatif"
  for M in \
    "https://packages.termux.dev/apt/termux-main" \
    "https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main" \
    "https://mirror.albony.xyz/termux-main"
  do
    info "  mencoba $M"
    echo "deb $M stable main" > "${PREFIX}/etc/apt/sources.list"
    if aptget update >>"$LOG" 2>&1; then
      ok "  mirror ini hidup"
      break
    fi
    warn "  gagal"
  done
fi

# d. pasang ulang paket yang terlibat (paksa versi cocok)
info "Memasang ulang openssl + libcurl (memaksa versi sinkron)…"
if aptget install --reinstall openssl libcurl >>"$LOG" 2>&1; then
  ok "openssl + libcurl dipasang ulang"
else
  warn "Pemasangan ulang ada peringatan"
fi

# e. full upgrade
info "apt full-upgrade (3–8 menit, jangan ditutup)…"
if aptget full-upgrade >>"$LOG" 2>&1; then
  ok "full-upgrade selesai"
else
  warn "full-upgrade ada peringatan"
fi

# ============================================================================
judul "[4] Verifikasi"
# ============================================================================

if curl_hidup; then
  ok "curl HIDUP: $(curl --version 2>/dev/null | head -1)"
  printf "\n"
  for p in openssl libcurl libngtcp2; do
    v=$(dpkg-query -W -f='${Version}' "$p" 2>/dev/null || true)
    [ -n "$v" ] && info "$p → $v"
  done
  printf "\n%s  Selesai. Sekarang bisa lanjut pasang ALMAR IQ:%s\n" "$OK" "$N"
  printf "    pkg install -y nodejs-lts git\n"
  printf "    %s\n" "$(printf 'curl -fsSL https://raw.githubusercontent.com/pratamadamar1305-dev/Almar-IQ-/arena/56ee0aef-almar-iq/install-termux.sh -o i.sh && bash i.sh')"
  printf "\n"
  exit 0
fi

# masih rusak
err "curl masih tidak bisa dipakai."
printf "\n"
info "Coba jalur manual — pakai wget (tidak memakai libcurl):"
info "  apt install -y wget"
info "  wget -qO- https://github.com >/dev/null && echo 'internet OK'"
printf "\n"
info "Bisa juga pasang ulang satu per satu:"
info "  apt install --reinstall openssl"
info "  apt install --reinstall libcurl"
info "  apt install --reinstall libngtcp2 libssh2"
printf "\n"
warn "Kalau semua di atas gagal, bootstrap Termux lu terlalu tua."
info "Perbaikan terakhir: pasang ulang Termux dari F-Droid."
info ""
info "  Sebelum itu, SELAMATKAN dulu folder kerja lu:"
info "    termux-setup-storage"
info "    cp -r ~/Almar-IQ- ~/storage/shared/almar-backup"
info "  Setelah Termux baru terpasang:"
info "    cp -r ~/storage/shared/almar-backup ~/Almar-IQ-"
printf "\n"
info "Log lengkap: $LOG"
printf "\n"
exit 1
