import { inviaPush, daB64 } from './push.js';

export const TIPI = {
  sospetti: 'Persone sospette',
  tentato_furto: 'Tentativo di furto',
  furto: 'Furto',
  illecito: 'Altro illecito',
};
const GIORNI_CONSERVAZIONE = 30;
const MAX_IN_ATTESA = 200;
const MAX_ALLEGATI = 4;
// Il deposito KV accetta al massimo 25 MB per file.
const MAX_BYTE = 20 * 1024 * 1024;
// Si accettano solo i servizi di notifica dei produttori di navigatori.
const SERVIZI_PUSH = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

class Errore extends Error {
  constructor(stato, messaggio) { super(messaggio); this.stato = stato; }
}
const risposta = (dati, status = 200) =>
  Response.json(dati, { status, headers: { 'Cache-Control': 'no-store' } });

async function impronta(s) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function campo(corpo, nome, max, obbligatorio = true) {
  const v = typeof corpo?.[nome] === 'string' ? corpo[nome].trim() : '';
  if (obbligatorio && !v) throw new Errore(400, `Manca il campo: ${nome}`);
  if (v.length > max) throw new Errore(400, `Campo troppo lungo: ${nome}`);
  return v;
}

const zone = (env) => env.ZONE.split(',').map((z) => z.trim()).filter(Boolean);

// Si accettano solo collegamenti di Google Maps: finiscono sul telefono di tutti gli iscritti.
const LINK_MAPS = /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.(com|it)|(www\.)?google\.(com|it)\/maps)([/?]|$)/;

// Controlli comuni a nuova segnalazione e modifica.
function segnalazioneValida(corpo, env) {
  const tipo = campo(corpo, 'tipo', 30);
  const zona = campo(corpo, 'zona', 60);
  const luogo = campo(corpo, 'luogo', 100, false);
  const descrizione = campo(corpo, 'descrizione', 1000);
  if (!Object.hasOwn(TIPI, tipo)) throw new Errore(400, 'Tipo di segnalazione non valido');
  if (!zone(env).includes(zona)) throw new Errore(400, 'Zona non valida');
  // Il punto sulla mappa è facoltativo: o entrambe le coordinate o nessuna.
  const numero = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
  const lat = numero(corpo.lat);
  const lon = numero(corpo.lon);
  const valida = (v, max) => Number.isFinite(v) && Math.abs(v) <= max;
  if ((lat !== null || lon !== null) && !(valida(lat, 90) && valida(lon, 180))) {
    throw new Errore(400, 'Posizione non valida');
  }
  const maps_url = campo(corpo, 'maps_url', 500, false);
  if (maps_url && !LINK_MAPS.test(maps_url)) throw new Errore(400, 'Incolla un collegamento di Google Maps (inizia con https://)');
  return { tipo, zona, luogo, descrizione, lat, lon, maps_url };
}

// Il tipo si riconosce dal contenuto, non da quello dichiarato.
function riconosci(b) {
  const inizia = (...v) => v.every((x, i) => b[i] === x);
  const testo = (da, a) => String.fromCharCode(...b.subarray(da, a));
  if (inizia(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (inizia(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (testo(0, 4) === 'RIFF' && testo(8, 12) === 'WEBP') return 'image/webp';
  if (inizia(0x1a, 0x45, 0xdf, 0xa3)) return 'video/webm';
  if (testo(4, 8) === 'ftyp') {
    const marca = testo(8, 12);
    if (/^(heic|heix|mif1|avif)/.test(marca)) return null;
    return marca.startsWith('qt') ? 'video/quicktime' : 'video/mp4';
  }
  return null;
}

// Nei video MP4/MOV la posizione GPS sta nei riquadri "udta" e "meta": si svuotano senza
// spostare nulla (diventano "free", stessa lunghezza), così il video resta leggibile.
export function togliDatiNascosti(b, inizio = 0, fine = b.length) {
  const vista = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = inizio; i + 8 <= fine;) {
    let lungo = vista.getUint32(i);
    let testata = 8;
    if (lungo === 1 && i + 16 <= fine) { lungo = Number(vista.getBigUint64(i + 8)); testata = 16; }
    if (lungo === 0) lungo = fine - i;
    if (lungo < testata || i + lungo > fine) return;
    const nome = String.fromCharCode(...b.subarray(i + 4, i + 8));
    if (['udta', 'meta', 'uuid'].includes(nome)) {
      b.set([0x66, 0x72, 0x65, 0x65], i + 4);
      b.fill(0, i + testata, i + lungo);
    } else if (['moov', 'trak', 'mdia'].includes(nome)) {
      togliDatiNascosti(b, i + testata, i + lungo);
    }
    i += lungo;
  }
}

// Cancella gli allegati scelti, sia il file sia la riga.
async function cancellaAllegati(env, condizione, ...valori) {
  const { results } = await env.DB.prepare(`SELECT id, chiave FROM allegati WHERE ${condizione}`).bind(...valori).all();
  for (const a of results) {
    await env.ALLEGATI.delete(a.chiave);
    await env.DB.prepare('DELETE FROM allegati WHERE id = ?').bind(a.id).run();
  }
}

async function cancellaScadute(env, limite) {
  await cancellaAllegati(env, 'segnalazione_id IN (SELECT id FROM segnalazioni WHERE creato < ?)', limite);
  await env.DB.prepare('DELETE FROM segnalazioni WHERE creato < ?').bind(limite).run();
  // Righe rimaste senza segnalazione (cancellata mentre si caricava il file).
  await cancellaAllegati(env, 'segnalazione_id NOT IN (SELECT id FROM segnalazioni)');
}

async function utenteDa(request, env) {
  const gettone = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (!gettone) throw new Errore(401, 'Registrazione richiesta');
  const u = await env.DB.prepare('SELECT * FROM utenti WHERE gettone = ?').bind(await impronta(gettone)).first();
  if (!u) throw new Errore(401, 'Registrazione non valida');
  return u;
}
function soloApprovati(u) {
  if (u.stato !== 'approvato') throw new Errore(403, 'Il tuo accesso non è ancora approvato');
  return u;
}
function soloCoordinatore(u) {
  soloApprovati(u);
  if (!u.coordinatore) throw new Errore(403, 'Riservato al coordinatore');
}

async function iscrizioneValida(corpo) {
  const endpoint = campo(corpo, 'endpoint', 1000);
  const p256dh = campo(corpo?.keys, 'p256dh', 200);
  const auth = campo(corpo?.keys, 'auth', 100);
  let url;
  try {
    url = new URL(endpoint);
    if (daB64(p256dh).length !== 65 || daB64(auth).length !== 16) throw new Error();
    // Fallisce se il punto non sta sulla curva.
    await crypto.subtle.importKey('raw', daB64(p256dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  } catch { throw new Errore(400, 'Iscrizione alle notifiche non valida'); }
  if (url.protocol !== 'https:' || !SERVIZI_PUSH.some((r) => r.test(url.hostname))) {
    throw new Errore(400, 'Servizio di notifica non riconosciuto');
  }
  return { endpoint, p256dh, auth };
}

async function avvisaTutti(env, segnalazione, autore) {
  const { results } = await env.DB.prepare(
    `SELECT i.* FROM iscrizioni i JOIN utenti u ON u.id = i.utente_id
     WHERE u.stato = 'approvato' AND u.id != ?`).bind(autore).all();
  const { id, tipo, zona, luogo, descrizione } = segnalazione;
  const messaggio = {
    titolo: `🚨 ${TIPI[tipo].toUpperCase()} – ${zona}`,
    testo: Array.from(`${luogo ? luogo + ': ' : ''}${descrizione}`).slice(0, 180).join(''),
    id,
  };
  const esiti = await Promise.allSettled(results.map(async (i) => {
    const r = await inviaPush(i, messaggio, env);
    if (r.status === 404 || r.status === 410) {
      await env.DB.prepare('DELETE FROM iscrizioni WHERE endpoint = ?').bind(i.endpoint).run();
    } else if (!r.ok) {
      console.log('Notifica non consegnata', r.status);
    }
  }));
  for (const e of esiti) if (e.status === 'rejected') console.error('Notifica fallita', e.reason?.message);
}

async function api(request, env, ctx) {
  const { pathname } = new URL(request.url);
  const rotta = `${request.method} ${pathname}`;
  // Il corpo dei file si legge più avanti, così com'è.
  const corpo = ['POST', 'PUT'].includes(request.method) && !pathname.endsWith('/allegati')
    ? await request.json().catch(() => ({})) : null;

  if (rotta === 'GET /api/configurazione') {
    const centro = (env.CENTRO || '45.763,8.617').split(',').map(Number);
    return risposta({ centro, zone: zone(env), tipi: TIPI, chiavePush: env.VAPID_PUBBLICA || '' });
  }

  if (rotta === 'POST /api/registrazione') {
    const nome = campo(corpo, 'nome', 50);
    const cognome = campo(corpo, 'cognome', 50);
    const indirizzo = campo(corpo, 'indirizzo', 120);
    const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM utenti WHERE stato = 'attesa'").first();
    if (n >= MAX_IN_ATTESA) throw new Errore(429, 'Troppe richieste in attesa: contatta il coordinatore');
    const gettone = crypto.randomUUID() + crypto.randomUUID();
    const stato = env.APPROVAZIONE === 'no' ? 'approvato' : 'attesa';
    await env.DB.prepare('INSERT INTO utenti (nome, cognome, indirizzo, gettone, stato, creato) VALUES (?,?,?,?,?,?)')
      .bind(nome, cognome, indirizzo, await impronta(gettone), stato, Date.now()).run();
    return risposta({ gettone }, 201);
  }

  const u = await utenteDa(request, env);

  if (rotta === 'GET /api/io') {
    return risposta({ nome: u.nome, stato: u.stato, coordinatore: !!u.coordinatore });
  }

  if (rotta === 'POST /api/coordinatore') {
    const codice = campo(corpo, 'codice', 200);
    if (u.stato === 'bloccato') throw new Errore(403, 'Accesso sospeso');
    // Al massimo 5 tentativi l'ora per iscritto.
    const { meta } = await env.DB.prepare(
      `UPDATE utenti SET tentativi = CASE WHEN ultimo_tentativo < ?1 THEN 1 ELSE tentativi + 1 END,
         ultimo_tentativo = ?2 WHERE id = ?3 AND (ultimo_tentativo < ?1 OR tentativi < 5)`)
      .bind(Date.now() - 3600000, Date.now(), u.id).run();
    if (!meta.changes) throw new Errore(429, 'Troppi tentativi: riprova tra un\'ora');
    const atteso = env.CODICE_COORDINATORE || '';
    if (atteso.length < 12 || (await impronta(codice)) !== (await impronta(atteso))) {
      throw new Errore(403, 'Codice errato');
    }
    await env.DB.prepare("UPDATE utenti SET coordinatore = 1, stato = 'approvato' WHERE id = ?").bind(u.id).run();
    return risposta({ ok: true });
  }

  if (rotta === 'POST /api/notifiche') {
    soloApprovati(u);
    const i = await iscrizioneValida(corpo);
    await env.DB.prepare(
      `INSERT INTO iscrizioni (endpoint, utente_id, p256dh, auth) VALUES (?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET utente_id = excluded.utente_id, p256dh = excluded.p256dh, auth = excluded.auth`)
      .bind(i.endpoint, u.id, i.p256dh, i.auth).run();
    return risposta({ ok: true });
  }

  const limite = Date.now() - GIORNI_CONSERVAZIONE * 86400000;

  if (rotta === 'GET /api/segnalazioni') {
    soloApprovati(u);
    await cancellaScadute(env, limite);
    const { results } = await env.DB.prepare(
      `SELECT s.id, s.tipo, s.zona, s.luogo, s.descrizione, s.creato, s.modificato, s.lat, s.lon, s.maps_url,
              s.utente_id = ?1 AS mia,
              u.nome || ' ' || substr(u.cognome, 1, 1) || '.' AS autore
       FROM segnalazioni s JOIN utenti u ON u.id = s.utente_id
       ORDER BY s.creato DESC LIMIT 100`).bind(u.id).all();
    const allegati = await env.DB.prepare(
      `SELECT id, segnalazione_id, mime FROM allegati WHERE segnalazione_id IN
         (SELECT id FROM segnalazioni ORDER BY creato DESC LIMIT 100) ORDER BY id`).all();
    return risposta(results.map((s) => ({
      ...s, allegati: allegati.results.filter((a) => a.segnalazione_id === s.id).map(({ id, mime }) => ({ id, mime })),
    })));
  }

  if (rotta === 'POST /api/segnalazioni') {
    soloApprovati(u);
    const { tipo, zona, luogo, descrizione, lat, lon, maps_url } = segnalazioneValida(corpo, env);
    const adesso = Date.now();
    // Limite e inserimento in un'unica istruzione: richieste contemporanee non lo superano.
    const { meta } = await env.DB.prepare(
      `INSERT INTO segnalazioni (utente_id, tipo, zona, luogo, descrizione, creato, lat, lon, maps_url)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
       WHERE NOT EXISTS (SELECT 1 FROM segnalazioni WHERE utente_id = ?1 AND creato > ?6 - 60000)
         AND (SELECT COUNT(*) FROM segnalazioni WHERE utente_id = ?1 AND creato > ?6 - 86400000) < 10`)
      .bind(u.id, tipo, zona, luogo, descrizione, adesso, lat, lon, maps_url).run();
    if (!meta.changes) throw new Errore(429, 'Hai già inviato una segnalazione: attendi prima di inviarne altre');
    ctx.waitUntil(avvisaTutti(env, { id: meta.last_row_id, tipo, zona, luogo, descrizione }, u.id));
    return risposta({ id: meta.last_row_id }, 201);
  }

  const modifica = rotta.match(/^PUT \/api\/segnalazioni\/(\d+)$/);
  if (modifica) {
    soloApprovati(u);
    const { tipo, zona, luogo, descrizione, lat, lon, maps_url } = segnalazioneValida(corpo, env);
    // Solo chi l'ha inviata può cambiarla. La modifica non manda una nuova notifica.
    const { meta } = await env.DB.prepare(
      `UPDATE segnalazioni SET tipo = ?, zona = ?, luogo = ?, descrizione = ?, lat = ?, lon = ?, maps_url = ?, modificato = ?
       WHERE id = ? AND utente_id = ? AND creato >= ?`)
      .bind(tipo, zona, luogo, descrizione, lat, lon, maps_url, Date.now(), Number(modifica[1]), u.id, limite).run();
    if (!meta.changes) throw new Errore(403, 'Puoi modificare solo le tue segnalazioni');
    return risposta({ ok: true });
  }

  const carica = rotta.match(/^POST \/api\/segnalazioni\/(\d+)\/allegati$/);
  if (carica) {
    soloApprovati(u);
    const id = Number(carica[1]);
    const sua = await env.DB.prepare('SELECT creato FROM segnalazioni WHERE id = ? AND utente_id = ? AND creato >= ?')
      .bind(id, u.id, limite).first();
    if (!sua) throw new Errore(403, 'Puoi aggiungere file solo alle tue segnalazioni');
    const troppo = new Errore(413, 'File troppo grande: massimo 20 MB');
    if (Number(request.headers.get('Content-Length')) > MAX_BYTE) throw troppo;
    const dati = new Uint8Array(await request.arrayBuffer());
    if (dati.length > MAX_BYTE) throw troppo;
    const mime = riconosci(dati);
    if (!mime) throw new Errore(415, 'Sono ammesse solo foto e video');
    if (mime === 'video/mp4' || mime === 'video/quicktime') togliDatiNascosti(dati);
    const chiave = crypto.randomUUID();
    const { meta } = await env.DB.prepare(
      `INSERT INTO allegati (segnalazione_id, mime, chiave) SELECT ?1, ?2, ?3
       WHERE (SELECT COUNT(*) FROM allegati WHERE segnalazione_id = ?1) < ?4`)
      .bind(id, mime, chiave, MAX_ALLEGATI).run();
    if (!meta.changes) throw new Errore(400, `Al massimo ${MAX_ALLEGATI} file per segnalazione`);
    // Il deposito li elimina da solo alla scadenza della segnalazione.
    const scadenza = Math.floor((sua.creato + GIORNI_CONSERVAZIONE * 86400000) / 1000);
    try {
      await env.ALLEGATI.put(chiave, dati, { expiration: Math.max(scadenza, Math.floor(Date.now() / 1000) + 120) });
    } catch (e) {
      await env.DB.prepare('DELETE FROM allegati WHERE chiave = ?').bind(chiave).run();
      throw e;
    }
    return risposta({ id: meta.last_row_id }, 201);
  }

  const allegato = rotta.match(/^(GET|DELETE) \/api\/allegati\/(\d+)$/);
  if (allegato) {
    soloApprovati(u);
    const a = await env.DB.prepare(
      `SELECT a.id, a.mime, a.chiave, s.utente_id FROM allegati a
       JOIN segnalazioni s ON s.id = a.segnalazione_id WHERE a.id = ? AND s.creato >= ?`)
      .bind(Number(allegato[2]), limite).first();
    if (!a) throw new Errore(404, 'File non trovato');
    if (allegato[1] === 'DELETE') {
      if (a.utente_id !== u.id && !u.coordinatore) throw new Errore(403, 'Non puoi togliere questo file');
      await cancellaAllegati(env, 'id = ?', a.id);
      return risposta({ ok: true });
    }
    const file = await env.ALLEGATI.get(a.chiave, 'arrayBuffer');
    if (!file) throw new Errore(404, 'File non trovato');
    return new Response(file, {
      headers: { 'Content-Type': a.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  }

  const cancella = rotta.match(/^DELETE \/api\/segnalazioni\/(\d+)$/);
  if (cancella) {
    soloCoordinatore(u);
    await cancellaAllegati(env, 'segnalazione_id = ?', Number(cancella[1]));
    await env.DB.prepare('DELETE FROM segnalazioni WHERE id = ?').bind(Number(cancella[1])).run();
    return risposta({ ok: true });
  }

  if (rotta === 'GET /api/utenti') {
    soloCoordinatore(u);
    const { results } = await env.DB.prepare(
      `SELECT id, nome, cognome, indirizzo, stato, coordinatore FROM utenti
       ORDER BY stato = 'attesa' DESC, cognome, nome`).all();
    return risposta(results);
  }

  const cambia = rotta.match(/^POST \/api\/utenti\/(\d+)$/);
  if (cambia) {
    soloCoordinatore(u);
    const stato = campo(corpo, 'stato', 20);
    if (!['approvato', 'bloccato'].includes(stato)) throw new Errore(400, 'Stato non valido');
    // Un coordinatore non può bloccarne un altro (né se stesso).
    await env.DB.prepare('UPDATE utenti SET stato = ? WHERE id = ? AND coordinatore = 0')
      .bind(stato, Number(cambia[1])).run();
    return risposta({ ok: true });
  }

  const elimina = rotta.match(/^DELETE \/api\/utenti\/(\d+)$/);
  if (elimina) {
    soloCoordinatore(u);
    // Cancella tutti i dati dell'iscritto (mai quelli di un coordinatore).
    const scelti = '(SELECT id FROM utenti WHERE id = ?1 AND coordinatore = 0)';
    await cancellaAllegati(env, `segnalazione_id IN (SELECT id FROM segnalazioni WHERE utente_id IN ${scelti})`, Number(elimina[1]));
    for (const sql of [
      `DELETE FROM iscrizioni WHERE utente_id IN ${scelti}`,
      `DELETE FROM segnalazioni WHERE utente_id IN ${scelti}`,
      'DELETE FROM utenti WHERE id = ?1 AND coordinatore = 0',
    ]) await env.DB.prepare(sql).bind(Number(elimina[1])).run();
    return risposta({ ok: true });
  }

  throw new Errore(404, 'Non trovato');
}

export default {
  // Ogni notte cancella le segnalazioni scadute, anche se nessuno apre l'elenco.
  async scheduled(evento, env) {
    await cancellaScadute(env, Date.now() - GIORNI_CONSERVAZIONE * 86400000);
  },
  async fetch(request, env, ctx) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, ctx);
    } catch (e) {
      if (e instanceof Errore) return risposta({ errore: e.message }, e.stato);
      console.error(e);
      return risposta({ errore: 'Errore del servizio' }, 500);
    }
  },
};
