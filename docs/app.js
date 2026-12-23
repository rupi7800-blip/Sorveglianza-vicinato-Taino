const $ = (s) => document.querySelector(s);
let config, io;
let segnalazioni = [];
let aperture = 0;
let inModifica = null;
// Da dove viene il punto: 'mano' (toccato o posizione del telefono), 'no' (tolto), '' (cercato o salvato).
let originePunto = '';
let mappaScelta, segnaposto, mappaDettaglio, segnapostoDettaglio;

function avvisa(testo) {
  const a = $('#avviso');
  a.textContent = testo;
  a.hidden = !testo;
  if (testo) a.scrollIntoView({ block: 'center' });
}

function leggiGettone() { return localStorage.getItem('gettone'); }

const autorizzazione = () => ({ Authorization: `Bearer ${leggiGettone() || ''}` });

// Rimpicciolisce le foto (e con questo toglie i dati nascosti, posizione compresa).
async function prepara(file) {
  if (file.type.startsWith('video/')) return file;
  let immagine;
  try { immagine = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
    throw new Error(`Formato di foto non leggibile: ${file.name}`);
  }
  const scala = Math.min(1, 1600 / Math.max(immagine.width, immagine.height));
  const tela = document.createElement('canvas');
  tela.width = Math.round(immagine.width * scala);
  tela.height = Math.round(immagine.height * scala);
  tela.getContext('2d').drawImage(immagine, 0, 0, tela.width, tela.height);
  return new Promise((si) => tela.toBlob(si, 'image/jpeg', 0.85));
}

async function caricaFile(id, files) {
  const errori = [];
  for (const file of files) {
    try {
      const corpo = await prepara(file);
      if (corpo.size > 20 * 1024 * 1024) throw new Error(`${file.name} supera i 20 MB`);
      const r = await fetch(`/api/segnalazioni/${id}/allegati`, { method: 'POST', headers: autorizzazione(), body: corpo });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).errore || 'Caricamento non riuscito');
    } catch (e) { errori.push(e.message); }
  }
  return errori;
}

let indirizziTemporanei = [];
function liberaFile() {
  indirizziTemporanei.forEach(URL.revokeObjectURL);
  indirizziTemporanei = [];
  $('#d-allegati').replaceChildren();
}

function mostraAllegati(s) {
  liberaFile();
  for (const a of s.allegati) {
    const riquadro = crea('div');
    riquadro.append(crea('p', 'Carico il file…', 'nota'));
    $('#d-allegati').append(riquadro);
    fetch('/api/allegati/' + a.id, { headers: autorizzazione() }).then(async (r) => {
      if (!r.ok) throw new Error();
      const dati = await r.blob();
      if (!riquadro.isConnected) return;
      const indirizzo = URL.createObjectURL(dati);
      indirizziTemporanei.push(indirizzo);
      const video = a.mime.startsWith('video/');
      const media = crea(video ? 'video' : 'img');
      media.src = indirizzo;
      if (video) { media.controls = true; media.playsInline = true; } else { media.alt = 'Foto della segnalazione'; }
      riquadro.replaceChildren(media);
      if (s.mia || io.coordinatore) {
        riquadro.append(pulsante('Togli questo file', async () => {
          if (!confirm('Togliere il file?')) return;
          await chiama('allegati/' + a.id, 'DELETE');
          riquadro.remove();
          await mostraSegnalazioni();
        }));
      }
    }).catch(() => riquadro.replaceChildren(crea('p', 'File non disponibile.', 'nota')));
  }
}

async function chiama(percorso, metodo = 'GET', corpo) {
  const r = await fetch('/api/' + percorso, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leggiGettone() || ''}` },
    body: corpo && JSON.stringify(corpo),
  });
  const dati = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(dati.errore || 'Errore di collegamento'), { stato: r.status });
  return dati;
}

function crea(tag, testo, classe) {
  const e = document.createElement(tag);
  if (testo) e.textContent = testo;
  if (classe) e.className = classe;
  return e;
}
function pulsante(testo, azione) {
  const b = crea('button', testo, 'secondario');
  b.type = 'button';
  b.onclick = () => esegui(b, azione);
  return b;
}
async function esegui(bottone, azione) {
  bottone.disabled = true;
  avvisa('');
  try { await azione(); } catch (e) { avvisa(e.message); }
  bottone.disabled = false;
}
function alInvio(selettore, azione) {
  $(selettore).addEventListener('submit', (ev) => {
    ev.preventDefault();
    const modulo = ev.target;
    esegui(modulo.querySelector('button:not([type=button])'), () => azione(Object.fromEntries(new FormData(modulo)), modulo));
  });
}

const quando = (t) => new Date(t).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
const intestazione = (s) => `${config.tipi[s.tipo]} – ${s.zona}`;
const dettagli = (s) => [quando(s.creato), s.autore, s.luogo, s.modificato && `modificata il ${quando(s.modificato)}`]
  .filter(Boolean).join(' · ');

// Collegamento a Google Maps: quello incollato, altrimenti la via (Google conosce i civici) o il punto.
const LINK_MAPS = /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.(com|it)|(www\.)?google\.(com|it)\/maps)([/?]|$)/;
function linkMaps(s) {
  if (s.maps_url && LINK_MAPS.test(s.maps_url)) return s.maps_url;
  const conCivico = /\d/.test(s.luogo);
  const cerca = !conCivico && s.lat !== null ? `${s.lat},${s.lon}` : s.luogo && `${s.luogo}, Taino VA`;
  return cerca ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(cerca) : '';
}
function collegamentoMaps(a, indirizzo) {
  a.href = indirizzo;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = '🧭 Apri in Google Maps';
  a.className = 'maps';
  return a;
}

function creaMappa(id) {
  const mappa = L.map(id).setView(config.centro, 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(mappa);
  return mappa;
}
// Segnaposto disegnato, senza immagini esterne.
const punto = (posizione) => L.circleMarker(posizione, { radius: 11, color: '#fff', weight: 3, fillColor: '#b3261e', fillOpacity: 1 });

function scegliPunto(lat, lon) {
  const modulo = $('#segnalazione');
  const presente = lat !== null && lat !== undefined;
  modulo.elements.lat.value = presente ? lat : '';
  modulo.elements.lon.value = presente ? lon : '';
  segnaposto?.remove();
  segnaposto = presente && mappaScelta ? punto([lat, lon]).addTo(mappaScelta) : null;
}

// Trasforma l'indirizzo scritto in un punto sulla mappa (OpenStreetMap), solo nel comune di Taino.
const cercati = new Map();
async function chiediMappa(parametri) {
  const domanda = new URLSearchParams({ format: 'jsonv2', limit: '5', addressdetails: '1', countrycodes: 'it', ...parametri });
  const controllo = new AbortController();
  const attesa = setTimeout(() => controllo.abort(), 6000);
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?' + domanda, { signal: controllo.signal });
    if (!r.ok) throw new Error();
    // Si scartano le vie con lo stesso nome nei comuni vicini.
    return (await r.json()).find((t) => /, Taino,/.test(t.display_name));
  } catch {
    throw new Error('Ricerca indirizzo non disponibile: tocca la mappa nel punto giusto.');
  } finally {
    clearTimeout(attesa);
  }
}
async function cercaIndirizzo(testo) {
  if (cercati.has(testo)) return cercati.get(testo);
  const via = testo.replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim();
  let t = await chiediMappa({ street: via, city: 'Taino' });
  if (!t) {
    // Luoghi come «Municipio»; il servizio chiede al massimo una domanda al secondo.
    await new Promise((si) => setTimeout(si, 1100));
    t = await chiediMappa({ q: `${via}, Taino` });
  }
  const trovato = t ? { lat: Number(t.lat), lon: Number(t.lon), civico: !!t.address?.house_number } : null;
  cercati.set(testo, trovato);
  return trovato;
}
const esitoRicerca = (t) => (!t ? 'Indirizzo non trovato: tocca la mappa nel punto giusto.'
  : t.civico ? 'Indirizzo trovato sulla mappa.'
    : 'Trovata la via, non il numero civico: tocca la mappa per correggere il punto.');

async function trovaIndirizzo() {
  const testo = $('#segnalazione').elements.luogo.value.trim();
  if (!testo) throw new Error('Scrivi prima la via.');
  const t = await cercaIndirizzo(testo);
  $('#scelta-punto').open = true;
  apriMappaScelta();
  if (t) {
    originePunto = '';
    scegliPunto(t.lat, t.lon);
    mappaScelta.setView([t.lat, t.lon], 18, { animate: false });
  }
  $('#esito-ricerca').textContent = esitoRicerca(t);
}

function apriMappaScelta() {
  if (!mappaScelta) {
    mappaScelta = creaMappa('mappa-scelta');
    mappaScelta.on('click', (e) => { originePunto = 'mano'; scegliPunto(e.latlng.lat, e.latlng.wrap().lng); });
  }
  mappaScelta.invalidateSize();
  const { lat, lon } = $('#segnalazione').elements;
  if (lat.value) {
    scegliPunto(Number(lat.value), Number(lon.value));
    mappaScelta.setView([lat.value, lon.value], 16);
  } else {
    mappaScelta.setView(config.centro, 14);
  }
}

function apri(id) {
  const s = segnalazioni.find((v) => v.id === id);
  if (!s) return avvisa('Segnalazione non più disponibile.');
  const haPunto = s.lat !== null;
  $('#d-titolo').textContent = intestazione(s);
  $('#d-dati').textContent = dettagli(s);
  $('#d-testo').textContent = s.descrizione;
  $('#d-senza-punto').hidden = haPunto;
  $('#d-senza-punto').textContent = 'Punto preciso non indicato: la mappa mostra Taino.';
  mostraAllegati(s);
  const maps = linkMaps(s);
  $('#d-maps').hidden = !maps;
  if (maps) collegamentoMaps($('#d-maps'), maps);
  $('#modifica').hidden = !s.mia;
  $('#modifica').onclick = () => { $('#dettaglio').close(); avviaModifica(s); };
  ingrandisci(false);
  if (!$('#dettaglio').open) $('#dettaglio').showModal();
  mappaDettaglio ||= creaMappa('mappa-dettaglio');
  mappaDettaglio.invalidateSize();
  mappaDettaglio.setView(haPunto ? [s.lat, s.lon] : config.centro, haPunto ? 17 : 14, { animate: false });
  segnapostoDettaglio?.remove();
  segnapostoDettaglio = haPunto ? punto([s.lat, s.lon]).addTo(mappaDettaglio) : null;
  // Segnalazione senza punto ma con la via: si cerca al momento.
  const richiesta = ++aperture;
  if (!haPunto && s.luogo) {
    cercaIndirizzo(s.luogo).then((t) => {
      if (!t || richiesta !== aperture || !$('#dettaglio').open) return;
      mappaDettaglio.setView([t.lat, t.lon], 17, { animate: false });
      segnapostoDettaglio = punto([t.lat, t.lon]).addTo(mappaDettaglio);
      $('#d-senza-punto').textContent = t.civico ? 'Punto ricavato dall\'indirizzo.' : 'Punto approssimativo, ricavato dalla via.';
    }).catch(() => {});
  }
}

function ingrandisci(grande) {
  $('#riquadro-mappa').classList.toggle('grande', grande);
  $('#ingrandisci').textContent = grande ? 'Riduci mappa' : 'Ingrandisci mappa';
  mappaDettaglio?.invalidateSize();
}

function avviaModifica(s) {
  inModifica = s.id;
  originePunto = s.lat !== null ? 'mano' : '';
  $('#esito-ricerca').textContent = '';
  $('#file').value = '';
  const modulo = $('#segnalazione');
  for (const nome of ['tipo', 'zona', 'luogo', 'descrizione', 'maps_url']) modulo.elements[nome].value = s[nome] || '';
  scegliPunto(s.lat, s.lon);
  if ($('#scelta-punto').open) apriMappaScelta();
  $('#titolo-modulo').textContent = 'Modifica segnalazione';
  $('#invia').textContent = 'Salva modifiche';
  $('#annulla').hidden = false;
  modulo.scrollIntoView();
}

function chiudiModulo() {
  inModifica = null;
  originePunto = '';
  $('#esito-ricerca').textContent = '';
  $('#segnalazione').reset();
  scegliPunto(null, null);
  $('#scelta-punto').open = false;
  $('#titolo-modulo').textContent = 'Nuova segnalazione';
  $('#invia').textContent = 'Invia segnalazione';
  $('#annulla').hidden = true;
}

async function mostraSegnalazioni() {
  segnalazioni = await chiama('segnalazioni');
  const voci = segnalazioni.map((s) => {
    const li = crea('li', '', s.tipo);
    const corpo = crea('div', '', 'apri');
    corpo.tabIndex = 0;
    corpo.setAttribute('role', 'button');
    corpo.onclick = () => apri(s.id);
    corpo.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); apri(s.id); } };
    corpo.append(
      crea('strong', intestazione(s)),
      crea('small', dettagli(s)),
      crea('p', s.descrizione),
      crea('small', s.allegati.length ? `📎 ${s.allegati.length} tra foto e video` : ''),
      crea('span', 'Apri con mappa', 'collegamento'),
    );
    li.append(corpo);
    const maps = linkMaps(s);
    if (maps) li.append(collegamentoMaps(crea('a'), maps));
    if (s.mia) li.append(pulsante('Modifica', async () => avviaModifica(s)));
    if (io.coordinatore) {
      li.append(pulsante('Cancella', async () => {
        if (!confirm('Cancellare questa segnalazione?')) return;
        await chiama('segnalazioni/' + s.id, 'DELETE');
        if (inModifica === s.id) chiudiModulo();
        await mostraSegnalazioni();
      }));
    }
    return li;
  });
  $('#elenco').replaceChildren(...(voci.length ? voci : [crea('li', 'Nessuna segnalazione.')]));
}

// Apre la segnalazione indicata dalla notifica (indirizzo #s=numero).
function apriDaIndirizzo() {
  const trovato = location.hash.match(/^#s=(\d+)$/);
  if (!trovato || io?.stato !== 'approvato') return;
  history.replaceState(null, '', location.pathname);
  apri(Number(trovato[1]));
}

async function mostraIscritti() {
  const lista = await chiama('utenti');
  $('#iscritti').replaceChildren(...lista.map((u) => {
    const li = crea('li');
    li.append(crea('strong', `${u.cognome} ${u.nome}`), crea('small', `${u.indirizzo} · ${u.coordinatore ? 'coordinatore' : u.stato}`));
    const imposta = (stato) => async () => { await chiama('utenti/' + u.id, 'POST', { stato }); await mostraIscritti(); };
    if (!u.coordinatore) {
      if (u.stato !== 'approvato') li.append(pulsante('Approva', imposta('approvato')));
      if (u.stato !== 'bloccato') li.append(pulsante('Blocca', imposta('bloccato')));
      li.append(pulsante('Elimina dati', async () => {
        if (!confirm('Cancellare l\'iscritto e le sue segnalazioni?')) return;
        await chiama('utenti/' + u.id, 'DELETE');
        await mostraIscritti();
        await mostraSegnalazioni();
      }));
    }
    return li;
  }));
}

const daB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const notifichePossibili = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function iscriviNotifiche() {
  const reg = await navigator.serviceWorker.ready;
  const iscrizione = await reg.pushManager.getSubscription()
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: daB64(config.chiavePush) });
  await chiama('notifiche', 'POST', iscrizione.toJSON());
}

async function aggiornaNotifiche() {
  const bottone = $('#attiva-notifiche');
  bottone.hidden = true;
  if (!config.chiavePush) return;
  if (!notifichePossibili()) {
    avvisa('Per ricevere le notifiche su iPhone: tasto Condividi → «Aggiungi alla schermata Home», poi apri l\'app da lì.');
  } else if (Notification.permission === 'granted') {
    await iscriviNotifiche();
  } else if (Notification.permission === 'denied') {
    avvisa('Le notifiche sono bloccate: abilitale dalle impostazioni del telefono.');
  } else {
    bottone.hidden = false;
  }
}

async function disegna() {
  io = null;
  if (leggiGettone()) {
    try { io = await chiama('io'); } catch (e) {
      if (e.stato !== 401) throw e;
      localStorage.removeItem('gettone');
    }
  }
  $('#registrazione').hidden = !!io;
  // Su iPhone va aggiunta alla Home prima di registrarsi: lì la memoria è separata.
  $('#nota-iphone').hidden = !(/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone);
  $('#attesa').hidden = io?.stato !== 'attesa';
  $('#accesso-coordinatore').hidden = io?.stato !== 'attesa';
  $('#app').hidden = io?.stato !== 'approvato';
  if (io?.stato === 'bloccato') avvisa('Il tuo accesso è stato sospeso dal coordinatore.');
  if (io?.stato !== 'approvato') return;
  $('#coordinamento').hidden = !io.coordinatore;
  $('#sono-coordinatore').hidden = io.coordinatore;
  await mostraSegnalazioni();
  if (io.coordinatore) await mostraIscritti();
  await aggiornaNotifiche();
}

alInvio('#registrazione', async (dati) => {
  const { gettone } = await chiama('registrazione', 'POST', dati);
  localStorage.setItem('gettone', gettone);
  await disegna();
});
alInvio('#segnalazione', async (dati, modulo) => {
  const id = inModifica;
  const files = [...$('#file').files];
  if (files.length > 4) throw new Error('Al massimo 4 tra foto e video.');
  // Via scritta ma nessun punto: si cerca ora. Se non si trova, si invia lo stesso.
  let nota = '';
  const luogo = modulo.elements.luogo.value.trim();
  if (luogo && !dati.lat && originePunto !== 'no') {
    const t = await cercaIndirizzo(luogo).catch(() => null);
    if (t) Object.assign(dati, { lat: String(t.lat), lon: String(t.lon) });
    nota = !t ? '\n\nIndirizzo non trovato sulla mappa.'
      : t.civico ? '\n\nSulla mappa: indirizzo trovato.' : '\n\nSulla mappa: trovata la via, non il numero civico.';
  }
  if (!id && !confirm('Inviare la segnalazione a tutti gli iscritti?' + nota)) return;
  const esito = await chiama(id ? 'segnalazioni/' + id : 'segnalazioni', id ? 'PUT' : 'POST', dati);
  if (files.length) avvisa('Carico foto e video…');
  const errori = await caricaFile(id || esito.id, files);
  chiudiModulo();
  await mostraSegnalazioni();
  const fatto = (id ? 'Segnalazione modificata.' : 'Segnalazione inviata.') + (id ? nota.replace('\n\n', ' ') : '');
  avvisa(errori.length ? `${fatto} File non caricati: ${errori.join('; ')}. Usa «Modifica» per riprovare.` : fatto);
});
$('#annulla').onclick = chiudiModulo;
$('#scelta-punto').addEventListener('toggle', () => { if ($('#scelta-punto').open) apriMappaScelta(); });
$('#togli-punto').onclick = () => { originePunto = 'no'; $('#esito-ricerca').textContent = ''; scegliPunto(null, null); };
$('#cerca-via').onclick = (e) => esegui(e.target, trovaIndirizzo);
// Se cambia la via, un punto non messo a mano non vale più.
$('#segnalazione').elements.luogo.addEventListener('input', () => {
  if (originePunto === 'mano') return;
  originePunto = '';
  $('#esito-ricerca').textContent = '';
  scegliPunto(null, null);
});
$('#mia-posizione').onclick = (e) => esegui(e.target, async () => {
  const { coords } = await new Promise((si, no) => {
    if (!navigator.geolocation) return no(new Error('Posizione non disponibile.'));
    navigator.geolocation.getCurrentPosition(si, () => no(new Error('Posizione non disponibile: controlla il permesso.')), { enableHighAccuracy: true, timeout: 10000 });
  });
  originePunto = 'mano';
  scegliPunto(coords.latitude, coords.longitude);
  mappaScelta.setView([coords.latitude, coords.longitude], 17);
});
$('#ingrandisci').onclick = () => ingrandisci(!$('#riquadro-mappa').classList.contains('grande'));
$('#chiudi').onclick = () => $('#dettaglio').close();
$('#dettaglio').addEventListener('close', liberaFile);
window.addEventListener('hashchange', apriDaIndirizzo);
for (const s of ['#coordinatore', '#coordinatore-attesa']) {
  alInvio(s, async (dati, modulo) => {
    await chiama('coordinatore', 'POST', dati);
    modulo.reset();
    await disegna();
  });
}
$('#ricontrolla').onclick = (e) => esegui(e.target, disegna);
$('#attiva-notifiche').onclick = (e) => esegui(e.target, async () => {
  if (await Notification.requestPermission() === 'granted') await iscriviNotifiche();
  await aggiornaNotifiche();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && io?.stato === 'approvato') mostraSegnalazioni().catch((e) => avvisa(e.message));
});

// Il collegamento all'APK compare solo su Android, fuori dall'app, e se il file è pubblicato.
if (/Android/.test(navigator.userAgent) && !document.referrer.startsWith('android-app://')
    && !matchMedia('(display-mode: standalone)').matches) {
  fetch('vicinato-taino.apk', { method: 'HEAD' }).then((r) => { $('#scarica').hidden = !r.ok; }).catch(() => {});
}

(async () => {
  try {
    if ('serviceWorker' in navigator) {
      // Se non riesce si perdono le notifiche, ma si può comunque segnalare.
      await navigator.serviceWorker.register('sw.js').catch(() => {});
      navigator.serviceWorker.addEventListener('message', async (e) => {
        if (io?.stato !== 'approvato') return;
        await mostraSegnalazioni().catch(() => {});
        if (e.data?.apri) apri(e.data.apri);
      });
    }
    config = await chiama('configurazione');
    const opzioni = (select, voci) => $(select).replaceChildren(
      new Option('Scegli…', ''), ...voci.map(([v, t]) => new Option(t, v)));
    opzioni('[name=tipo]', Object.entries(config.tipi));
    opzioni('[name=zona]', config.zone.map((z) => [z, z]));
    await disegna();
    apriDaIndirizzo();
  } catch (e) {
    avvisa(e.message);
  }
})();
