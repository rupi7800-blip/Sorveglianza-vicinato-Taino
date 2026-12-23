// Versione di prova per GitHub Pages: imita il servizio dentro il navigatore.
// Nessun dato lascia il telefono e nessun altro riceve qualcosa.
(() => {
  const TIPI = { sospetti: 'Persone sospette', tentato_furto: 'Tentativo di furto', furto: 'Furto', illecito: 'Altro illecito' };
  const ZONE = ['Taino centro', 'Cheglio', 'Altra zona'];
  const vera = window.fetch.bind(window);
  const leggi = () => JSON.parse(localStorage.getItem('prova') || '{"utente":null,"voci":[],"n":0}');
  const salva = (d) => localStorage.setItem('prova', JSON.stringify(d));
  const rispondi = (dati, status = 200) => new Response(JSON.stringify(dati), { status, headers: { 'Content-Type': 'application/json' } });
  const deposito = () => caches.open('prova-allegati');
  const posto = (id) => new URL('allegato-' + id, location.href).href;
  const togli = async (lista) => { const c = await deposito(); for (const a of lista) await c.delete(posto(a.id)); };

  async function notifica(titolo, testo, id) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(titolo, {
      body: testo, icon: 'icona-192.png', badge: 'distintivo.png', tag: `segnalazione-${id}`,
      vibrate: [400, 150, 400, 150, 800], requireInteraction: true, data: { id },
    });
  }

  async function servizio(percorso, metodo, corpo) {
    const d = leggi();
    if (percorso === 'configurazione') return rispondi({ centro: [45.763, 8.617], zone: ZONE, tipi: TIPI, chiavePush: '' });
    if (percorso === 'registrazione') {
      // Nella prova si è subito approvati e coordinatori, per vedere tutto.
      d.utente = JSON.parse(corpo);
      salva(d);
      return rispondi({ gettone: 'prova' }, 201);
    }
    if (!d.utente) return rispondi({ errore: 'Registrazione richiesta' }, 401);
    const u = d.utente;
    if (percorso === 'io') return rispondi({ nome: u.nome, stato: 'approvato', coordinatore: true });
    if (percorso === 'utenti') return rispondi([{ id: 1, ...u, stato: 'approvato', coordinatore: 1 }]);
    if (percorso === 'segnalazioni' && metodo === 'GET') return rispondi(d.voci);
    if (percorso === 'segnalazioni') {
      const s = JSON.parse(corpo);
      const nuova = { ...s, id: ++d.n, creato: Date.now(), modificato: null, mia: 1, allegati: [],
        lat: s.lat ? Number(s.lat) : null, lon: s.lon ? Number(s.lon) : null, autore: `${u.nome} ${u.cognome[0]}.` };
      d.voci.unshift(nuova);
      salva(d);
      // Ritardo per far vedere l'arrivo della notifica.
      setTimeout(() => notifica(`🚨 ${TIPI[s.tipo].toUpperCase()} – ${s.zona}`, s.descrizione.slice(0, 180), nuova.id), 3000);
      return rispondi({ id: nuova.id }, 201);
    }

    let m = percorso.match(/^segnalazioni\/(\d+)(\/allegati)?$/);
    if (m) {
      const s = d.voci.find((v) => v.id === Number(m[1]));
      if (!s) return rispondi({ errore: 'Segnalazione non trovata' }, 404);
      if (m[2]) {
        if (s.allegati.length >= 4) return rispondi({ errore: 'Al massimo 4 file per segnalazione' }, 400);
        const id = ++d.n;
        await (await deposito()).put(posto(id), new Response(corpo, { headers: { 'Content-Type': corpo.type } }));
        s.allegati.push({ id, mime: corpo.type });
      } else if (metodo === 'DELETE') {
        await togli(s.allegati);
        d.voci = d.voci.filter((v) => v !== s);
      } else {
        const n = JSON.parse(corpo);
        Object.assign(s, n, { lat: n.lat ? Number(n.lat) : null, lon: n.lon ? Number(n.lon) : null, modificato: Date.now() });
      }
      salva(d);
      return rispondi({ ok: true });
    }

    m = percorso.match(/^allegati\/(\d+)$/);
    if (m) {
      const id = Number(m[1]);
      if (metodo === 'DELETE') {
        await togli([{ id }]);
        for (const s of d.voci) s.allegati = s.allegati.filter((a) => a.id !== id);
        salva(d);
        return rispondi({ ok: true });
      }
      return (await (await deposito()).match(posto(id))) || rispondi({ errore: 'File non trovato' }, 404);
    }
    return rispondi({ errore: 'Non disponibile nella prova' }, 404);
  }

  window.fetch = (indirizzo, opzioni = {}) => (typeof indirizzo === 'string' && indirizzo.startsWith('/api/')
    ? servizio(indirizzo.slice(5), opzioni.method || 'GET', opzioni.body)
    : vera(indirizzo, opzioni));

  document.addEventListener('DOMContentLoaded', () => {
    const riquadro = document.createElement('section');
    riquadro.id = 'prova';
    const testo = document.createElement('p');
    testo.textContent = 'VERSIONE DI PROVA: i dati restano solo su questo telefono e nessun altro riceve le segnalazioni.';
    const pulsante = (scritta, azione) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'secondario';
      b.textContent = scritta;
      b.style.marginTop = '.5rem';
      b.onclick = azione;
      return b;
    };
    riquadro.append(testo,
      pulsante('🔔 Prova la notifica', async () => {
        if (!('Notification' in window) || await Notification.requestPermission() !== 'granted') {
          testo.textContent = 'Notifiche non consentite o non disponibili (su iPhone: aggiungi prima alla schermata Home).';
          return;
        }
        await notifica('🚨 FURTO – Cheglio', 'Notifica di prova', 0);
      }),
      pulsante('Cancella i dati di prova', async () => {
        localStorage.removeItem('prova');
        localStorage.removeItem('gettone');
        await caches.delete('prova-allegati');
        location.reload();
      }));
    document.querySelector('main').prepend(riquadro);
  });
})();
