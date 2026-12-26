#!/bin/sh
# Builds nzinc.aab, for Google Play, and nzinc.apk, for direct download, in the folder given last.
# Usage: android/build.sh android.jar bundletool.jar nzinc.keystore password folder
# On Ubuntu: apt install aapt dalvik-exchange android-sdk-platform-23. android.jar holds the classes of Android 16 (API 36). bundletool.jar is on github.com/google/bundletool.
# Raise versionCode in AndroidManifest.xml before each release. Always sign with the same keystore, or phones will refuse the update.
set -eu
jar=$(realpath "$1"); bundletool=$(realpath "$2"); keystore=$(realpath "$3"); export KEYPASS="$4"; to=$(realpath "$5")
# Only styles that Android has had since version 6 are used, and their numbers never change.
resources=/usr/lib/android-sdk/platforms/android-23/android.jar
alias=$(keytool -list -keystore "$keystore" -storepass:env KEYPASS 2>/dev/null | sed -n 's/,.*PrivateKeyEntry.*//p')
cd "$(dirname "$0")"
out=$(mktemp -d)
mkdir -p "$out/classes" "$out/base/manifest" "$out/base/dex"
javac -nowarn --release 8 -cp "$jar" -d "$out/classes" src/*.java
dalvik-exchange --dex --min-sdk-version=24 --output="$out/base/dex/classes.dex" "$out/classes"
aapt2 compile --dir res -o "$out/res.zip"
aapt2 link --proto-format --auto-add-overlay -I "$resources" --manifest AndroidManifest.xml -o "$out/linked.apk" "$out/res.zip"
(cd "$out/base" && unzip -q ../linked.apk && mv AndroidManifest.xml manifest/ && zip -qr ../base.zip .)
rm -f "$to/nzinc.aab"
java -jar "$bundletool" build-bundle --modules="$out/base.zip" --output="$to/nzinc.aab"
jarsigner -keystore "$keystore" -storepass:env KEYPASS "$to/nzinc.aab" "$alias" >/dev/null
printf %s "$KEYPASS" > "$out/pass"
java -jar "$bundletool" build-apks --bundle="$to/nzinc.aab" --output="$out/all.apks" --mode=universal --aapt2="$(command -v aapt2)" --ks="$keystore" --ks-pass="file:$out/pass" --ks-key-alias="$alias" --key-pass="file:$out/pass"
unzip -p "$out/all.apks" universal.apk > "$to/nzinc.apk"
rm -rf "$out"
