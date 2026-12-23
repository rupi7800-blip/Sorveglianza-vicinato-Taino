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
   `public/leaflet`, con la sua licenza). Il punto si indica toccando la mappa o con «Sono qui».
6. Le segnalazioni più vecchie di 30 giorni vengono cancellate.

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
npm run chiavi
npx wrangler secret put VAPID_PUBBLICA
npx wrangler secret put VAPID_PRIVATA
npx wrangler secret put CODICE_COORDINATORE
npm run pubblica
```

## Limiti da conoscere

- Piano gratuito di Cloudflare: 50 invii verso l'esterno per richiesta, quindi circa 45-50 telefoni
  avvisati (e 10 ms di calcolo, che possono ridurre il numero). Oltre serve il piano a pagamento.
- iPhone: le notifiche arrivano solo dopo «Aggiungi alla schermata Home» (iOS 16.4 o successivo).
- Il suono è quello di sistema: un'applicazione web non può imporne uno proprio.
- Chi cambia telefono o cancella i dati del navigatore deve registrarsi di nuovo.
- Prima dell'uso reale servono un'informativa sulla riservatezza (GDPR) e un responsabile dei dati.
