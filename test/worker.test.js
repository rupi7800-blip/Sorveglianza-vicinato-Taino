import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createECDH, createPublicKey, randomBytes, verify } from 'node:crypto';
import * as ece from 'http_ece';
import worker, { togliDatiNascosti } from '../src/worker.js';

// Sostituto minimo di D1 sopra SQLite in memoria.
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return {
    prepare(sql) {
      let v = [];
      const q = {
        bind: (...x) => { v = x; return q; },
        first: async () => db.prepare(sql).get(...v) ?? null,
        all: async () => ({ results: db.prepare(sql).all(...v) }),
        run: async () => {
          const r = db.prepare(sql).run(...v);
          return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
        },
      };
      return q;
    },
  };
}

function kv() {
  const m = new Map();
  return { m, put: async (k, v) => m.set(k, v), get: async (k) => m.get(k) ?? null, delete: async (k) => m.delete(k) };
}

async function ambiente() {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const env = {
    DB: d1(), ALLEGATI: kv(), ZONE: 'Taino centro,Cheglio', APPROVAZIONE: 'si', CONTATTO_PUSH: 'https://example.org',
    CODICE_COORDINATORE: 'codice-di-prova-lungo',
    VAPID_PUBBLICA: Buffer.from(await crypto.subtle.exportKey('raw', publicKey)).toString('base64url'),
    VAPID_PRIVATA: (await crypto.subtle.exportKey('jwk', privateKey)).d,
  };
  const attese = [];
  const chiama = async (metodo, percorso, gettone, corpo) => {
    const r = await worker.fetch(new Request('https://x.test/api/' + percorso, {
      method: metodo, headers: gettone ? { Authorization: 'Bearer ' + gettone } : {},
      body: corpo && JSON.stringify(corpo),
    }), env, { waitUntil: (p) => attese.push(p) });
    await Promise.all(attese.splice(0));
    return { stato: r.status, dati: await r.json() };
  };
  const registra = async (nome) =>
    (await chiama('POST', 'registrazione', null, { nome, cognome: 'Prova', indirizzo: 'Via di prova 1' })).dati.gettone;
  const scambia = (metodo, percorso, gettone, corpo) => worker.fetch(new Request('https://x.test/api/' + percorso, {
    method: metodo, headers: { Authorization: 'Bearer ' + gettone }, body: corpo,
  }), env, { waitUntil() {} });
  return { env, chiama, registra, scambia };
}

function telefono(endpoint = 'https://fcm.googleapis.com/fcm/send/abc') {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, iscrizione: { endpoint, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } } };
}

const furto = { tipo: 'furto', zona: 'Cheglio', luogo: 'Via di prova', descrizione: 'Descrizione di prova' };

test('registrazione, approvazione, segnalazione e notifica cifrata', async (t) => {
  const { env, chiama, registra } = await ambiente();
  const capo = await registra('Capo');
  const vicino = await registra('Vicino');

  assert.equal((await chiama('GET', 'segnalazioni', vicino)).stato, 403);
  assert.equal((await chiama('POST', 'coordinatore', capo, { codice: 'sbagliato' })).stato, 403);
  assert.equal((await chiama('POST', 'coordinatore', capo, { codice: env.CODICE_COORDINATORE })).stato, 200);
  const elenco = (await chiama('GET', 'utenti', capo)).dati;
  const id = elenco.find((u) => u.nome === 'Vicino').id;
  assert.equal((await chiama('POST', `utenti/${id}`, capo, { stato: 'approvato' })).stato, 200);
  assert.equal((await chiama('GET', 'utenti', vicino)).stato, 403);

  const tel = telefono();
  assert.equal((await chiama('POST', 'notifiche', vicino, tel.iscrizione)).stato, 200);

  const inviate = [];
  t.mock.method(globalThis, 'fetch', async (url, opz) => { inviate.push({ url, ...opz }); return new Response(null, { status: 201 }); });
  assert.equal((await chiama('POST', 'segnalazioni', capo, furto)).stato, 201);
  assert.equal(inviate.length, 1);

  const chiaro = ece.decrypt(Buffer.from(inviate[0].body), { version: 'aes128gcm', privateKey: tel.ecdh, authSecret: tel.auth.toString('base64url') });
  const messaggio = JSON.parse(chiaro.toString());
  assert.equal(messaggio.titolo, '🚨 FURTO – Cheglio');
  assert.equal(messaggio.testo, 'Via di prova: Descrizione di prova');

  const [, jwt, k] = inviate[0].headers.Authorization.match(/^vapid t=(.+), k=(.+)$/);
  const [testa, corpo, firma] = jwt.split('.');
  const punto = Buffer.from(k, 'base64url');
  const chiave = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: punto.subarray(1, 33).toString('base64url'), y: punto.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${testa}.${corpo}`), { key: chiave, dsaEncoding: 'ieee-p1363' }, Buffer.from(firma, 'base64url')));

  const viste = (await chiama('GET', 'segnalazioni', vicino)).dati;
  assert.equal(viste[0].autore, 'Capo P.');
  assert.equal(viste[0].indirizzo, undefined);

  assert.equal((await chiama('POST', 'segnalazioni', capo, furto)).stato, 429);
  assert.equal((await chiama('DELETE', `segnalazioni/${viste[0].id}`, vicino)).stato, 403);
  assert.equal((await chiama('DELETE', `segnalazioni/${viste[0].id}`, capo)).stato, 200);

  await chiama('POST', `utenti/${id}`, capo, { stato: 'bloccato' });
  assert.equal((await chiama('GET', 'segnalazioni', vicino)).stato, 403);
});

test('rifiuta dati non validi', async () => {
  const { env, chiama, registra } = await ambiente();
  assert.equal((await chiama('POST', 'registrazione', null, { nome: 'Solo' })).stato, 400);
  assert.equal((await chiama('GET', 'segnalazioni', 'inventato')).stato, 401);
  env.APPROVAZIONE = 'no';
  const g = await registra('Uno');
  assert.equal((await chiama('POST', 'segnalazioni', g, { ...furto, tipo: 'constructor' })).stato, 400);
  assert.equal((await chiama('POST', 'segnalazioni', g, { ...furto, zona: 'Altrove' })).stato, 400);
  for (const endpoint of ['https://cattivo.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.cattivo.example/x']) {
    assert.equal((await chiama('POST', 'notifiche', g, telefono(endpoint).iscrizione)).stato, 400);
  }
});

test('tentativi limitati, blocco definitivo e cancellazione dei dati', async () => {
  const { env, chiama, registra } = await ambiente();
  const capo = await registra('Capo');
  await chiama('POST', 'coordinatore', capo, { codice: env.CODICE_COORDINATORE });
  const altro = await registra('Altro');
  for (let i = 0; i < 5; i++) assert.equal((await chiama('POST', 'coordinatore', altro, { codice: 'sbagliato' })).stato, 403);
  assert.equal((await chiama('POST', 'coordinatore', altro, { codice: env.CODICE_COORDINATORE })).stato, 429);

  const terzo = await registra('Terzo');
  const trova = async (nome) => (await chiama('GET', 'utenti', capo)).dati.find((u) => u.nome === nome);
  const { id } = await trova('Terzo');
  await chiama('POST', `utenti/${id}`, capo, { stato: 'bloccato' });
  assert.equal((await chiama('POST', 'coordinatore', terzo, { codice: env.CODICE_COORDINATORE })).stato, 403);
  assert.equal((await chiama('DELETE', `utenti/${id}`, capo)).stato, 200);
  assert.equal(await trova('Terzo'), undefined);
  assert.equal((await chiama('GET', 'io', terzo)).stato, 401);
});

test('modifica solo da chi ha inviato, con punto sulla mappa', async (t) => {
  const { env, chiama, registra } = await ambiente();
  env.APPROVAZIONE = 'no';
  const autore = await registra('Autore');
  const altro = await registra('Altro');
  assert.equal((await chiama('POST', 'segnalazioni', autore, { ...furto, lat: 45.7 })).stato, 400);
  assert.equal((await chiama('POST', 'segnalazioni', autore, { ...furto, lat: 'x', lon: 8 })).stato, 400);
  const { id } = (await chiama('POST', 'segnalazioni', autore, { ...furto, lat: '45.76', lon: '8.61' })).dati;

  const inviate = [];
  t.mock.method(globalThis, 'fetch', async () => { inviate.push(1); return new Response(null, { status: 201 }); });
  const nuova = { ...furto, descrizione: 'Testo corretto', lat: '', lon: '' };
  assert.equal((await chiama('PUT', `segnalazioni/${id}`, altro, nuova)).stato, 403);
  assert.equal((await chiama('PUT', `segnalazioni/${id}`, autore, { ...nuova, zona: 'Altrove' })).stato, 400);
  let [s] = (await chiama('GET', 'segnalazioni', altro)).dati;
  assert.deepEqual([s.mia, s.lat, s.lon, s.modificato], [0, 45.76, 8.61, null]);
  assert.equal((await chiama('PUT', `segnalazioni/${id}`, autore, nuova)).stato, 200);
  [s] = (await chiama('GET', 'segnalazioni', autore)).dati;
  assert.deepEqual([s.mia, s.descrizione, s.lat], [1, 'Testo corretto', null]);
  assert.ok(s.modificato);
  assert.equal(inviate.length, 0);
});

test('foto e video: controlli, accesso riservato e cancellazione', async () => {
  const { env, chiama, registra, scambia } = await ambiente();
  env.APPROVAZIONE = 'no';
  const autore = await registra('Autore');
  const altro = await registra('Altro');
  const { id } = (await chiama('POST', 'segnalazioni', autore, furto)).dati;
  const foto = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
  const su = (g, dati) => scambia('POST', `segnalazioni/${id}/allegati`, g, dati);

  assert.equal((await su(altro, foto)).status, 403);
  assert.equal((await su(autore, new TextEncoder().encode('<html>'))).status, 415);
  assert.equal((await su(autore, new Uint8Array(20 * 1024 * 1024 + 1))).status, 413);
  for (let i = 0; i < 4; i++) assert.equal((await su(autore, foto)).status, 201);
  assert.equal((await su(autore, foto)).status, 400);
  assert.equal(env.ALLEGATI.m.size, 4);

  const [{ allegati }] = (await chiama('GET', 'segnalazioni', altro)).dati;
  const letta = await scambia('GET', `allegati/${allegati[0].id}`, altro);
  assert.equal(letta.headers.get('Content-Type'), 'image/jpeg');
  assert.deepEqual(new Uint8Array(await letta.arrayBuffer()), foto);
  assert.equal((await scambia('GET', `allegati/${allegati[0].id}`, 'estraneo')).status, 401);
  assert.equal((await scambia('DELETE', `allegati/${allegati[0].id}`, altro)).status, 403);
  assert.equal((await scambia('DELETE', `allegati/${allegati[0].id}`, autore)).status, 200);
  assert.equal(env.ALLEGATI.m.size, 3);

  await chiama('POST', 'coordinatore', altro, { codice: env.CODICE_COORDINATORE });
  assert.equal((await chiama('DELETE', `segnalazioni/${id}`, altro)).stato, 200);
  assert.equal(env.ALLEGATI.m.size, 0);
});

test('toglie la posizione dai video senza cambiarne la lunghezza', () => {
  const riquadro = (nome, ...contenuto) => {
    const dentro = Buffer.concat(contenuto);
    const testa = Buffer.alloc(8);
    testa.writeUInt32BE(8 + dentro.length);
    testa.write(nome, 4, 'latin1');
    return Buffer.concat([testa, dentro]);
  };
  const posizione = Buffer.from('+45.7600+008.6100/');
  const video = new Uint8Array(Buffer.concat([
    riquadro('ftyp', Buffer.from('isom')),
    riquadro('moov', riquadro('udta', posizione), riquadro('trak', riquadro('meta', posizione))),
    riquadro('mdat', Buffer.from('immagini')),
  ]));
  const lunghezza = video.length;
  togliDatiNascosti(video);
  const dopo = Buffer.from(video).toString('latin1');
  assert.equal(video.length, lunghezza);
  assert.ok(!dopo.includes('+45.7600') && !dopo.includes('udta') && dopo.includes('immagini'));
});

test('accetta solo collegamenti di Google Maps', async () => {
  const { env, chiama, registra } = await ambiente();
  env.APPROVAZIONE = 'no';
  const g = await registra('Uno');
  for (const maps_url of ['javascript:alert(1)', 'https://cattivo.example/maps', 'https://www.google.com.cattivo.example/maps', 'https://www.google.com/url?q=x']) {
    assert.equal((await chiama('POST', 'segnalazioni', g, { ...furto, maps_url })).stato, 400);
  }
  const maps_url = 'https://maps.app.goo.gl/abc123';
  assert.equal((await chiama('POST', 'segnalazioni', g, { ...furto, maps_url })).stato, 201);
  assert.equal((await chiama('GET', 'segnalazioni', g)).dati[0].maps_url, maps_url);
});
