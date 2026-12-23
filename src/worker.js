import { inviaPush, daB64 } from './push.js';

export const TIPI = {
  sospetti: 'Persone sospette',
  tentato_furto: 'Tentativo di furto',
  furto: 'Furto',
  illecito: 'Altro illecito',
};
const GIORNI_CONSERVAZIONE = 30;
const MAX_IN_ATTESA = 200;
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

function iscrizioneValida(corpo) {
  const endpoint = campo(corpo, 'endpoint', 1000);
  const p256dh = campo(corpo?.keys, 'p256dh', 200);
  const auth = campo(corpo?.keys, 'auth', 100);
  let url;
  try {
    url = new URL(endpoint);
    if (daB64(p256dh).length !== 65 || daB64(auth).length !== 16) throw new Error();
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
    testo: `${luogo ? luogo + ': ' : ''}${descrizione}`.slice(0, 180),
    id,
  };
  await Promise.allSettled(results.map(async (i) => {
    const r = await inviaPush(i, messaggio, env);
    if (r.status === 404 || r.status === 410) {
      await env.DB.prepare('DELETE FROM iscrizioni WHERE endpoint = ?').bind(i.endpoint).run();
    } else if (!r.ok) {
      console.log('Notifica non consegnata', r.status);
    }
  }));
}

async function api(request, env, ctx) {
  const { pathname } = new URL(request.url);
  const rotta = `${request.method} ${pathname}`;
  const corpo = request.method === 'POST' ? await request.json().catch(() => ({})) : null;

  if (rotta === 'GET /api/configurazione') {
    return risposta({ zone: zone(env), tipi: TIPI, chiavePush: env.VAPID_PUBBLICA || '' });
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
    const atteso = env.CODICE_COORDINATORE || '';
    if (atteso.length < 12 || (await impronta(codice)) !== (await impronta(atteso))) {
      throw new Errore(403, 'Codice errato');
    }
    await env.DB.prepare("UPDATE utenti SET coordinatore = 1, stato = 'approvato' WHERE id = ?").bind(u.id).run();
    return risposta({ ok: true });
  }

  if (rotta === 'POST /api/notifiche') {
    soloApprovati(u);
    const i = iscrizioneValida(corpo);
    await env.DB.prepare(
      `INSERT INTO iscrizioni (endpoint, utente_id, p256dh, auth) VALUES (?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET utente_id = excluded.utente_id, p256dh = excluded.p256dh, auth = excluded.auth`)
      .bind(i.endpoint, u.id, i.p256dh, i.auth).run();
    return risposta({ ok: true });
  }

  const limite = Date.now() - GIORNI_CONSERVAZIONE * 86400000;

  if (rotta === 'GET /api/segnalazioni') {
    soloApprovati(u);
    await env.DB.prepare('DELETE FROM segnalazioni WHERE creato < ?').bind(limite).run();
    const { results } = await env.DB.prepare(
      `SELECT s.id, s.tipo, s.zona, s.luogo, s.descrizione, s.creato,
              u.nome || ' ' || substr(u.cognome, 1, 1) || '.' AS autore
       FROM segnalazioni s JOIN utenti u ON u.id = s.utente_id
       ORDER BY s.creato DESC LIMIT 100`).all();
    return risposta(results);
  }

  if (rotta === 'POST /api/segnalazioni') {
    soloApprovati(u);
    const tipo = campo(corpo, 'tipo', 30);
    const zona = campo(corpo, 'zona', 60);
    const luogo = campo(corpo, 'luogo', 100, false);
    const descrizione = campo(corpo, 'descrizione', 1000);
    if (!Object.hasOwn(TIPI, tipo)) throw new Errore(400, 'Tipo di segnalazione non valido');
    if (!zone(env).includes(zona)) throw new Errore(400, 'Zona non valida');
    const adesso = Date.now();
    const { minuto, giorno } = await env.DB.prepare(
      `SELECT COUNT(CASE WHEN creato > ? THEN 1 END) AS minuto, COUNT(*) AS giorno
       FROM segnalazioni WHERE utente_id = ? AND creato > ?`)
      .bind(adesso - 60000, u.id, adesso - 86400000).first();
    if (minuto >= 1 || giorno >= 10) throw new Errore(429, 'Hai già inviato una segnalazione: attendi prima di inviarne altre');
    const { meta } = await env.DB.prepare(
      'INSERT INTO segnalazioni (utente_id, tipo, zona, luogo, descrizione, creato) VALUES (?,?,?,?,?,?)')
      .bind(u.id, tipo, zona, luogo, descrizione, adesso).run();
    ctx.waitUntil(avvisaTutti(env, { id: meta.last_row_id, tipo, zona, luogo, descrizione }, u.id));
    return risposta({ id: meta.last_row_id }, 201);
  }

  const cancella = rotta.match(/^DELETE \/api\/segnalazioni\/(\d+)$/);
  if (cancella) {
    soloCoordinatore(u);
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

  throw new Errore(404, 'Non trovato');
}

export default {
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
