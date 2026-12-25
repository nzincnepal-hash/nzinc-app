#!/bin/sh
# Builds docs/nzinc.apk. Usage: android/build.sh android.jar nzinc.keystore password
# On Ubuntu: apt install aapt apksigner zipalign dalvik-exchange android-sdk-platform-23, which has android.jar. Raise versionCode in AndroidManifest.xml before each release.
# Always sign with the same keystore, or phones will refuse the update.
set -eu
jar=$(realpath "$1"); keystore=$(realpath "$2"); export KEYPASS="$3"
cd "$(dirname "$0")"
out=$(mktemp -d)
mkdir "$out/classes"
javac -nowarn --release 8 -cp "$jar" -d "$out/classes" src/*.java
dalvik-exchange --dex --min-sdk-version=24 --output="$out/classes.dex" "$out/classes"
aapt package -f -M AndroidManifest.xml -S res -I "$jar" -F "$out/raw.apk"
(cd "$out" && aapt add raw.apk classes.dex >/dev/null)
zipalign -f 4 "$out/raw.apk" "$out/aligned.apk"
apksigner sign --ks "$keystore" --ks-pass env:KEYPASS --out ../docs/nzinc.apk "$out/aligned.apk"
rm -rf "$out" ../docs/nzinc.apk.idsig
