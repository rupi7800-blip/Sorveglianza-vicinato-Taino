#!/bin/sh
# Costruisce l'APK firmato. Uso: sh script/apk.sh nome.sottodominio.workers.dev
# Servono ANDROID_HOME, gradle, PORTACHIAVI (percorso assoluto) e PAROLA_CHIAVE.
# Il portachiavi si crea una volta sola e va conservato: senza non si può aggiornare l'applicazione.
#   keytool -genkeypair -keystore vicinato.jks -alias vicinato -keyalg RSA -keysize 2048 -validity 10000
set -eu
: "${1:?indirizzo mancante}" "${PORTACHIAVI:?}" "${PAROLA_CHIAVE:?}"
cd "$(dirname "$0")/.."
gradle -p android -q :app:assembleRelease -Pindirizzo="$1"
cp android/app/build/outputs/apk/release/app-release.apk public/vicinato-taino.apk
impronta=$(keytool -list -v -keystore "$PORTACHIAVI" -alias vicinato -storepass:env PAROLA_CHIAVE | sed -n 's/.*SHA256: //p')
[ -n "$impronta" ] || { echo "Impronta del portachiavi non trovata" >&2; exit 1; }
mkdir -p public/.well-known
printf '[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"android_app","package_name":"it.taino.vicinato","sha256_cert_fingerprints":["%s"]}}]\n' "$impronta" > public/.well-known/assetlinks.json
echo "Fatto: public/vicinato-taino.apk (ora ripubblicare con: npm run pubblica)"
