// Genera le chiavi per le notifiche: da salvare come segreti, mai nel progetto.
const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
console.log('VAPID_PUBBLICA=' + Buffer.from(await crypto.subtle.exportKey('raw', publicKey)).toString('base64url'));
console.log('VAPID_PRIVATA=' + (await crypto.subtle.exportKey('jwk', privateKey)).d);
