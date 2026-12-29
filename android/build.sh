#!/usr/bin/env bash
# Pliego · compila el APK de Android sin Gradle:
#   aapt2 (recursos + assets) → javac → d8 → zipalign → apksigner
#
# Uso:   ./build.sh [--no-sync]
#   --no-sync  no vuelve a copiar ../dist a assets/www (usa lo que ya haya)
#
# Necesita el Android SDK (platforms;android-35 y build-tools 34/35/36) en
# $ANDROID_HOME, $ANDROID_SDK_ROOT o ~/android-sdk, y un JDK 11 o superior.
# La versión (versionName y versionCode) sale de ../package.json.
# La firma sale de android/keystore/pliego-release.p12 (en el repo) o, si se
# definen, de PLIEGO_KEYSTORE_FILE, PLIEGO_KEYSTORE_PASSWORD y PLIEGO_KEY_ALIAS.
# Si no hay keystore, se genera uno (y sus contraseñas) la primera vez.
#
# La fecha de classes.dex se fija para que el APK sea reproducible.
# Salida: android/build/Pliego.apk
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"

SYNC=1
for arg in "$@"; do
  case "$arg" in
    --no-sync) SYNC=0 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Opción desconocida: $arg" >&2; exit 2 ;;
  esac
done

# 1) Versión desde package.json (0.5.0 → versionName 0.5.0, versionCode 500)
if command -v node >/dev/null 2>&1; then
  VERSION_NAME="$(node -p "require('../package.json').version")"
  VERSION_CODE="$(node -p "const [a,b,c]=require('../package.json').version.split('.').map(Number); a*10000+b*100+(c||0)")"
else
  VERSION_NAME="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' ../package.json | head -1)"
  VERSION_CODE="$(echo "$VERSION_NAME" | awk -F. '{printf "%d", $1*10000 + $2*100 + ($3 + 0)}')"
fi
echo "· Pliego $VERSION_NAME (versionCode $VERSION_CODE)"

# 2) Android SDK y herramientas
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/android-sdk}}"
PLATFORM="${PLATFORM:-android-35}"
BT_VER="${BT_VER:-}"
if [ -z "$BT_VER" ]; then
  for v in 36.0.0 35.0.0 34.0.0; do
    if [ -d "$SDK/build-tools/$v" ]; then BT_VER="$v"; break; fi
  done
fi
BUILD_TOOLS="$SDK/build-tools/$BT_VER"
ANDROID_JAR="$SDK/platforms/$PLATFORM/android.jar"
for f in "$BUILD_TOOLS/aapt2" "$BUILD_TOOLS/d8" "$BUILD_TOOLS/zipalign" "$BUILD_TOOLS/apksigner" "$ANDROID_JAR"; do
  if [ ! -e "$f" ]; then
    echo "Falta $f" >&2
    echo "Instala el SDK:  sdkmanager \"platforms;$PLATFORM\" \"build-tools;36.0.0\"" >&2
    exit 1
  fi
done
command -v javac >/dev/null 2>&1 || { echo "Falta javac (instala un JDK 11 o superior)" >&2; exit 1; }
command -v zip >/dev/null 2>&1 || { echo "Falta zip" >&2; exit 1; }

# 3) Copia de la web compilada (../dist) a assets/www
if [ "$SYNC" = "1" ]; then
  DIST="$ROOT/../dist"
  [ -f "$DIST/index.html" ] || { echo "No encuentro $DIST/index.html. Compila antes la web: VITE_BASE=/ npm run build" >&2; exit 1; }
  rm -rf "$ROOT/assets/www"
  mkdir -p "$ROOT/assets/www"
  cp -a "$DIST/." "$ROOT/assets/www/"
fi
[ -f "$ROOT/assets/www/index.html" ] || { echo "Falta android/assets/www/index.html (ejecuta ./build.sh sin --no-sync)" >&2; exit 1; }
if ! grep -q 'src="/assets/' "$ROOT/assets/www/index.html"; then
  echo "La web de assets/www no está compilada con base '/'. Ejecuta: VITE_BASE=/ npm run build" >&2
  exit 1
fi

# 4) Clave de firma: variables de entorno > keystore del repo > generar uno nuevo
KEY_DIR="$ROOT/keystore"
KEY_PROPS="$KEY_DIR/keystore.properties"
DEFAULT_KEY="$KEY_DIR/pliego-release.p12"
if [ -f "$KEY_PROPS" ]; then
  if [ -z "${PLIEGO_KEYSTORE_PASSWORD:-}" ]; then
    PLIEGO_KEYSTORE_PASSWORD="$(grep -E '^storePassword=' "$KEY_PROPS" | head -1 | cut -d= -f2-)"
  fi
  if [ -z "${PLIEGO_KEY_ALIAS:-}" ]; then
    PLIEGO_KEY_ALIAS="$(grep -E '^keyAlias=' "$KEY_PROPS" | head -1 | cut -d= -f2-)"
  fi
fi
KEYSTORE="${PLIEGO_KEYSTORE_FILE:-$DEFAULT_KEY}"
ALIAS="${PLIEGO_KEY_ALIAS:-pliego}"
if [ ! -f "$KEYSTORE" ]; then
  echo "· Generando clave de firma nueva en $KEYSTORE"
  mkdir -p "$(dirname "$KEYSTORE")"
  if [ -z "${PLIEGO_KEYSTORE_PASSWORD:-}" ]; then
    PLIEGO_KEYSTORE_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | cut -c1-18)"
  fi
  keytool -genkeypair -keystore "$KEYSTORE" -storetype PKCS12 -alias "$ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Pliego, OU=Pliego, O=Alefthau, L=Madrid, C=ES" \
    -storepass "$PLIEGO_KEYSTORE_PASSWORD" -keypass "$PLIEGO_KEYSTORE_PASSWORD"
  if [ "$KEYSTORE" = "$DEFAULT_KEY" ] && [ ! -f "$KEY_PROPS" ]; then
    (umask 077; printf 'storeFile=keystore/pliego-release.p12\nkeyAlias=%s\nstorePassword=%s\n' "$ALIAS" "$PLIEGO_KEYSTORE_PASSWORD" > "$KEY_PROPS")
    chmod 600 "$KEY_PROPS"
  fi
fi
: "${PLIEGO_KEYSTORE_PASSWORD:?Falta la contraseña del keystore (PLIEGO_KEYSTORE_PASSWORD o keystore/keystore.properties)}"

# 5) Compilar
BUILD="$ROOT/build"
rm -rf "$BUILD"
mkdir -p "$BUILD/gen" "$BUILD/classes" "$BUILD/dex"

echo "· aapt2 compile"
"$BUILD_TOOLS/aapt2" compile --dir "$ROOT/res" -o "$BUILD/res.zip"

echo "· aapt2 link (recursos + assets/www)"
# aapt2 link solo inyecta --version-code/--version-name si el manifest no los
# trae; se quitan en una copia para que mande la versión de package.json.
MANIFEST="$BUILD/AndroidManifest.xml"
sed -E -e 's/[[:space:]]android:versionCode="[^"]*"//' \
       -e 's/[[:space:]]android:versionName="[^"]*"//' \
  "$ROOT/AndroidManifest.xml" > "$MANIFEST"
"$BUILD_TOOLS/aapt2" link -o "$BUILD/base.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$MANIFEST" \
  -R "$BUILD/res.zip" \
  --java "$BUILD/gen" \
  -A "$ROOT/assets" \
  --auto-add-overlay \
  --min-sdk-version 26 --target-sdk-version 35 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME"

echo "· javac"
javac -encoding UTF-8 --release 11 -Xlint:-options \
  -classpath "$ANDROID_JAR" -d "$BUILD/classes" \
  $(find "$ROOT/src" "$BUILD/gen" -name '*.java')

echo "· d8"
"$BUILD_TOOLS/d8" --release --min-api 26 --lib "$ANDROID_JAR" --output "$BUILD/dex" \
  $(find "$BUILD/classes" -name '*.class')
touch -t 198001010000 "$BUILD/dex/classes.dex"
(cd "$BUILD/dex" && zip -q -u -X "$BUILD/base.apk" classes.dex)

echo "· zipalign"
"$BUILD_TOOLS/zipalign" -f -p 4 "$BUILD/base.apk" "$BUILD/aligned.apk"

echo "· apksigner"
PLIEGO_KS_PASS="$PLIEGO_KEYSTORE_PASSWORD" "$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE" --ks-type PKCS12 --ks-key-alias "$ALIAS" \
  --ks-pass env:PLIEGO_KS_PASS --key-pass env:PLIEGO_KS_PASS \
  --out "$BUILD/Pliego.apk" "$BUILD/aligned.apk"

# 6) Comprobaciones (sin tuberías con head/grep -q para no provocar SIGPIPE)
APK="$BUILD/Pliego.apk"
echo "· verificación"
"$BUILD_TOOLS/apksigner" verify --verbose "$APK" > "$BUILD/verify.txt"
sed -n '1,4p' "$BUILD/verify.txt"
"$BUILD_TOOLS/aapt2" dump badging "$APK" > "$BUILD/badging.txt"
grep -E "^(package|sdkVersion|minSdkVersion|targetSdkVersion|application-label:|application-icon-480|launchable-activity)" "$BUILD/badging.txt" | sed -n '1,8p'
unzip -l "$APK" > "$BUILD/contents.txt"
grep -F "assets/www/index.html" "$BUILD/contents.txt" > /dev/null || { echo "ERROR: falta assets/www/index.html en el APK" >&2; exit 1; }
echo "· APK: $APK ($(du -h "$APK" | cut -f1))  sha256 $(sha256sum "$APK" | cut -d' ' -f1)"
echo "Listo: $APK"
