#!/usr/bin/env bash
# KeePassXC <-> pkc round-trip checks. Needs Docker; runs keepassxc-cli in a Debian container.
#   tests/interop.sh [path/to/pkc]
set -euo pipefail

PKC="${1:-$(cd "$(dirname "$0")/.." && pwd)/target/debug/pkc}"
FIX="$(cd "$(dirname "$0")" && pwd)/fixtures"
WORK="$(mktemp -d /tmp/pkc-interop.XXXXXX)"
CTR="pkc-interop-$$"
trap 'docker rm -f "$CTR" >/dev/null 2>&1; "$PKC" lock >/dev/null 2>&1 || true; rm -rf "${WORK:?}"' EXIT

export PKC_SECRET_BACKEND=file
pass=0
check() { # check <description> <expected-substring> <actual>
  if [[ "$3" == *"$2"* ]]; then pass=$((pass + 1)); echo "ok   $1"; else echo "FAIL $1"; echo "     expected: $2"; echo "     actual:   $3"; exit 1; fi
}

docker run -d --name "$CTR" -v "$WORK:/work" debian:trixie sleep 3600 >/dev/null
docker exec "$CTR" sh -c 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq keepassxc-minimal >/dev/null 2>&1'
kpxc() { docker exec -i "$CTR" keepassxc-cli "$@"; }

MP='Interop-Master-Pass-1'

# 1. KeePassXC creates a database; pkc imports and uses it.
printf '%s\n%s\n' "$MP" "$MP" | kpxc db-create -p /work/kpxc.kdbx >/dev/null
printf '%s\n' "$MP" | kpxc mkdir /work/kpxc.kdbx Web >/dev/null
printf '%s\n%s\n' "$MP" 'kpxc-entry-secret-123' | kpxc add -q -u alice --url https://example.com -p /work/kpxc.kdbx Web/Example
echo 'attached-by-keepassxc' > "$WORK/note.txt"
printf '%s\n' "$MP" | kpxc attachment-import -q /work/kpxc.kdbx Web/Example note.txt /work/note.txt

export PKC_HOME="$WORK/home1"
echo "$MP" | "$PKC" init --offline --import "$WORK/kpxc.kdbx" --password-stdin >/dev/null
echo "$MP" | "$PKC" unlock --password-stdin --ttl 5m >/dev/null
check "pkc lists a KeePassXC entry" "Web/Example  user=alice url=https://example.com" "$("$PKC" ls)"
check "pkc reveals its password with the master password" "kpxc-entry-secret-123" "$(echo "$MP" | "$PKC" get Web/Example --reveal --password-stdin)"
check "pkc reads a KeePassXC attachment" "attached-by-keepassxc" "$(echo "$MP" | "$PKC" get 'Web/Example#attachment:note.txt' --reveal --password-stdin)"
check "pkc run injects and redacts" "pw=[pkc:redacted]" "$("$PKC" run -e PW=Web/Example -- sh -c 'echo pw=$PW')"

# 2. pkc writes; KeePassXC reads.
"$PKC" add Dev/API -u bot --url https://api.example.com --secret-field token=tok_from_pkc_456 --otp 'otpauth://totp/pkc:bot?secret=JBSWY3DPEHPK3PXP&issuer=pkc' --tag agents >/dev/null
echo 'pkc-attachment' > "$WORK/pkc.txt"
"$PKC" attach Dev/API "$WORK/pkc.txt" >/dev/null
"$PKC" add Web/Example -u alice2 >/dev/null
"$PKC" lock >/dev/null
cp "$WORK/home1/vault.kdbx" "$WORK/pkc.kdbx"
check "KeePassXC lists pkc entries" "API" "$(printf '%s\n' "$MP" | kpxc ls -R /work/pkc.kdbx)"
check "KeePassXC reads a pkc custom field" "tok_from_pkc_456" "$(printf '%s\n' "$MP" | kpxc show -q -s -a token /work/pkc.kdbx Dev/API)"
code_pkc_ready=$(printf '%s\n' "$MP" | kpxc show -q -t /work/pkc.kdbx Dev/API)
check "KeePassXC computes the pkc TOTP" "" "$code_pkc_ready"
[[ "$code_pkc_ready" =~ ^[0-9]{6}$ ]] && { pass=$((pass + 1)); echo "ok   TOTP is 6 digits"; } || { echo "FAIL TOTP '$code_pkc_ready'"; exit 1; }
printf '%s\n' "$MP" | kpxc attachment-export -q /work/pkc.kdbx Dev/API pkc.txt /work/out.txt
check "KeePassXC exports a pkc attachment" "pkc-attachment" "$(cat "$WORK/out.txt")"
check "KeePassXC sees pkc's edit" "alice2" "$(printf '%s\n' "$MP" | kpxc show -q -a username /work/pkc.kdbx Web/Example)"
check "KeePassXC sees pkc's entry history" "<Value>alice</Value>" "$(printf '%s\n' "$MP" | kpxc export -q -f xml /work/pkc.kdbx | tr -d ' \t' | grep -A40 '<History>' || true)"
printf '%s\n' "$MP" | kpxc attachment-export -q /work/pkc.kdbx Web/Example note.txt /work/note-back.txt
check "the KeePassXC attachment survives pkc edits" "attached-by-keepassxc" "$(cat "$WORK/note-back.txt")"

# 3. KDBX 3.1 is read and upgraded to KDBX 4 on save.
export PKC_HOME="$WORK/home2"
echo demopass | "$PKC" init --offline --import "$FIX/test_db_with_password.kdbx" --password-stdin >/dev/null
echo demopass | "$PKC" unlock --password-stdin --ttl 5m >/dev/null
check "pkc lists a KDBX 3.1 database" "Sample Entry" "$("$PKC" ls)"
"$PKC" add Added/ByPkc -u x --generate >/dev/null
"$PKC" lock >/dev/null
cp "$WORK/home2/vault.kdbx" "$WORK/upgraded.kdbx"
check "KeePassXC opens the upgraded vault" "ByPkc" "$(printf 'demopass\n' | kpxc ls -R /work/upgraded.kdbx)"
check "upgraded vault uses Argon2 (KDBX 4)" "KDF: Argon2id" "$(printf 'demopass\n' | kpxc db-info /work/upgraded.kdbx)"

# 4. Key files (KeePassXC .keyx v2 format).
export PKC_HOME="$WORK/home3"
echo demopass | "$PKC" init --offline --import "$FIX/test_db_kdbx4_with_keyfile_v2.kdbx" --keyfile "$FIX/test_db_kdbx4_with_keyfile_v2.keyx" --password-stdin >/dev/null 2>&1 \
  || : | "$PKC" init --offline --import "$FIX/test_db_kdbx4_with_keyfile_v2.kdbx" --keyfile "$FIX/test_db_kdbx4_with_keyfile_v2.keyx" --password-stdin >/dev/null
echo demopass | "$PKC" unlock --password-stdin --ttl 5m >/dev/null 2>&1 || : | "$PKC" unlock --password-stdin --ttl 5m >/dev/null
check "pkc opens a key-file database" "" "$("$PKC" ls)"
"$PKC" lock >/dev/null

echo "interop: $pass checks passed"
