// Notifiche push (RFC 8291 cifratura, RFC 8292 VAPID) con sola WebCrypto.
const testo = new TextEncoder();

export const daB64 = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const inB64 = (b) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function unisci(...parti) {
  const out = new Uint8Array(parti.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parti) { out.set(p, i); i += p.length; }
  return out;
}

async function hkdf(sale, chiave, info, lunghezza) {
  const k = await crypto.subtle.importKey('raw', chiave, 'HKDF', false, ['deriveBits']);
  const bit = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sale, info }, k, lunghezza * 8);
  return new Uint8Array(bit);
}

export async function cifra(contenuto, p256dh, auth) {
  const curva = { name: 'ECDH', namedCurve: 'P-256' };
  const pubDestinatario = daB64(p256dh);
  const chiaveDestinatario = await crypto.subtle.importKey('raw', pubDestinatario, curva, false, []);
  const coppia = await crypto.subtle.generateKey(curva, true, ['deriveBits']);
  const pubMittente = new Uint8Array(await crypto.subtle.exportKey('raw', coppia.publicKey));
  const segreto = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: chiaveDestinatario }, coppia.privateKey, 256));

  const ikm = await hkdf(daB64(auth), segreto,
    unisci(testo.encode('WebPush: info\0'), pubDestinatario, pubMittente), 32);
  const sale = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(sale, ikm, testo.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(sale, ikm, testo.encode('Content-Encoding: nonce\0'), 12);

  const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cifrato = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce }, k, unisci(testo.encode(contenuto), new Uint8Array([2]))));

  // Intestazione: sale(16) | dimensione record(4) = 4096 | lunghezza chiave(1) | chiave mittente
  return unisci(sale, new Uint8Array([0, 0, 16, 0, pubMittente.length]), pubMittente, cifrato);
}

async function vapid(endpoint, env) {
  const pub = daB64(env.VAPID_PUBBLICA);
  const chiave = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATA,
    x: inB64(pub.slice(1, 33)), y: inB64(pub.slice(33, 65)),
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const codifica = (o) => inB64(testo.encode(JSON.stringify(o)));
  const daFirmare = `${codifica({ typ: 'JWT', alg: 'ES256' })}.${codifica({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.CONTATTO_PUSH,
  })}`;
  const firma = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, chiave, testo.encode(daFirmare));
  return `vapid t=${daFirmare}.${inB64(firma)}, k=${env.VAPID_PUBBLICA}`;
}

export async function inviaPush(iscrizione, messaggio, env) {
  return fetch(iscrizione.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapid(iscrizione.endpoint, env),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'high',
    },
    body: await cifra(JSON.stringify(messaggio), iscrizione.p256dh, iscrizione.auth),
  });
}
