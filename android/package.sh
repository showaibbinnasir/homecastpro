#!/bin/bash
# Signs the APK and writes android.json, which installed copies read to find updates.
# Usage: package.sh unsigned.apk folder   with ANDROID_KEY (the key file in base64) and ANDROID_KEY_PASSWORD set.
# If ANDROID_CERT is set, the key must be that one: phones refuse updates signed with any other.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
version=$(node -p "require('$here/package.json').version")
tools=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
key=$(mktemp); trap 'rm -f "$key" "$key.apk"' EXIT
base64 -d <<<"$ANDROID_KEY" > "$key"
"$tools/zipalign" -f -P 16 4 "$1" "$key.apk"
out="$2/Homecast-$version.apk"
"$tools/apksigner" sign --ks "$key" --ks-type PKCS12 --ks-key-alias homecast --ks-pass env:ANDROID_KEY_PASSWORD --v4-signing-enabled false --out "$out" "$key.apk"
cert=$("$tools/apksigner" verify --print-certs "$out" | sed -n 's/^.*certificate SHA-256 digest: //p' | head -1)
if [ -n "${ANDROID_CERT:-}" ] && [ "$cert" != "$ANDROID_CERT" ]; then echo "This is not Homecast's signing key." >&2; exit 1; fi
node -e '
  const fs = require("fs"); const crypto = require("crypto"); const path = require("path");
  const [file, notes, version] = process.argv.slice(1); const apk = fs.readFileSync(file);
  fs.writeFileSync(path.join(path.dirname(file), "android.json"), JSON.stringify({
    version, file: path.basename(file), size: apk.length, sha256: crypto.createHash("sha256").update(apk).digest("hex"),
    notes: fs.readFileSync(notes, "utf8"),
  }));
' "$out" "$here/build/release-notes.md" "$version"
echo "$out signed by $cert"
