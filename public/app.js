const $ = (s) => document.querySelector(s);
let config, io;

function avvisa(testo) {
  const a = $('#avviso');
  a.textContent = testo;
  a.hidden = !testo;
  if (testo) a.scrollIntoView({ block: 'center' });
}

function leggiGettone() { return localStorage.getItem('gettone'); }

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
    esegui(modulo.querySelector('button'), () => azione(Object.fromEntries(new FormData(modulo)), modulo));
  });
}

async function mostraSegnalazioni() {
  const lista = await chiama('segnalazioni');
  const voci = lista.map((s) => {
    const li = crea('li', '', s.tipo);
    li.append(
      crea('strong', `${config.tipi[s.tipo]} – ${s.zona}`),
      crea('small', `${new Date(s.creato).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })} · ${s.autore}${s.luogo ? ' · ' + s.luogo : ''}`),
      crea('p', s.descrizione),
    );
    if (io.coordinatore) {
      li.append(pulsante('Cancella', async () => {
        if (!confirm('Cancellare questa segnalazione?')) return;
        await chiama('segnalazioni/' + s.id, 'DELETE');
        await mostraSegnalazioni();
      }));
    }
    return li;
  });
  $('#elenco').replaceChildren(...(voci.length ? voci : [crea('li', 'Nessuna segnalazione.')]));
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
  if (!confirm('Inviare la segnalazione a tutti gli iscritti?')) return;
  await chiama('segnalazioni', 'POST', dati);
  modulo.reset();
  await mostraSegnalazioni();
  avvisa('Segnalazione inviata.');
});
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

(async () => {
  try {
    if ('serviceWorker' in navigator) {
      await navigator.serviceWorker.register('sw.js');
      navigator.serviceWorker.addEventListener('message', () => mostraSegnalazioni().catch(() => {}));
    }
    config = await chiama('configurazione');
    const opzioni = (select, voci) => $(select).replaceChildren(
      new Option('Scegli…', ''), ...voci.map(([v, t]) => new Option(t, v)));
    opzioni('[name=tipo]', Object.entries(config.tipi));
    opzioni('[name=zona]', config.zone.map((z) => [z, z]));
    await disegna();
  } catch (e) {
    avvisa(e.message);
  }
})();
