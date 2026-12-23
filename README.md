# Sorveglianza di vicinato – Taino

Applicazione semplice per segnalare persone sospette, furti e illeciti a Taino (VA),
con notifica sui telefoni degli iscritti. Uso privato, vedi `LICENSE` (rupi7800-blip).

## Come funziona

1. Ci si registra con nome, cognome e indirizzo.
2. Il coordinatore approva l'iscritto (si disattiva con `APPROVAZIONE` = `no` in `wrangler.jsonc`;
   in quel caso chiunque conosca l'indirizzo dell'applicazione può leggere e inviare segnalazioni).
3. Si sceglie tipo e zona, si scrive la descrizione: gli altri iscritti ricevono la notifica.
4. Chi ha inviato una segnalazione può modificarla (senza una nuova notifica).
5. Aprendo una segnalazione si vede la mappa, ingrandibile (OpenStreetMap; libreria Leaflet in
   `public/leaflet`, con la sua licenza). Il punto si ricava dalla via scritta
   (ricerca OpenStreetMap, che riceve il testo della via) oppure si indica toccando la mappa o con «Sono qui».
6. Si possono allegare fino a 4 foto o video (20 MB l'uno), visibili solo agli iscritti.
7. Le segnalazioni più vecchie di 30 giorni vengono cancellate.

Ogni segnalazione con via o punto ha il collegamento «Apri in Google Maps»; si può anche incollare
un collegamento di Google Maps (sono accettati solo quelli).

Le zone e il centro della mappa si cambiano nelle voci `ZONE` e `CENTRO` di `wrangler.jsonc`.

## Prova sul computer

```
npm install
npm run chiavi            # copiare le due righe nel file .dev.vars
                          # e aggiungere CODICE_COORDINATORE=... (almeno 12 caratteri)
npm run database-locale
npm run avvia
npm test
```

## Pubblicazione (Cloudflare)

```
npx wrangler d1 create vicinato        # copiare l'identificativo in wrangler.jsonc
npx wrangler d1 execute vicinato --remote --file=schema.sql
npx wrangler kv namespace create ALLEGATI   # copiare l'identificativo in wrangler.jsonc
npm run chiavi
npx wrangler secret put VAPID_PUBBLICA
npx wrangler secret put VAPID_PRIVATA
npx wrangler secret put CODICE_COORDINATORE
npm run pubblica
```

## Applicazione Android (APK)

Dopo la pubblicazione: `sh script/apk.sh indirizzo-del-servizio` (dettagli dentro il file), poi
`npm run pubblica` di nuovo. L'APK si scarica dal sito. Su Android va consentita l'installazione
da origini sconosciute. Funziona con Chrome installato. Su iPhone non esiste APK: si usa
«Aggiungi alla schermata Home».

## Limiti da conoscere

- Piano gratuito di Cloudflare: 50 invii verso l'esterno per richiesta, quindi circa 45-50 telefoni
  avvisati (e 10 ms di calcolo, che possono ridurre il numero). Oltre serve il piano a pagamento.
- iPhone: le notifiche arrivano solo dopo «Aggiungi alla schermata Home» (iOS 16.4 o successivo).
- Il suono è quello di sistema: un'applicazione web non può imporne uno proprio.
- Chi cambia telefono o cancella i dati del navigatore deve registrarsi di nuovo.
- Prima dell'uso reale servono un'informativa sulla riservatezza (GDPR) e un responsabile dei dati.

## Versione di prova (GitHub Pages)

`docs/` è l'interfaccia con un servizio finto nel navigatore: i dati restano sul telefono, nessuno riceve
nulla. Dopo ogni modifica a `public/` o `demo/` rigenerarla con `npm run prova-pages`.
