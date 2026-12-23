CREATE TABLE IF NOT EXISTS utenti (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  cognome TEXT NOT NULL,
  indirizzo TEXT NOT NULL,
  gettone TEXT NOT NULL UNIQUE,
  stato TEXT NOT NULL DEFAULT 'attesa' CHECK (stato IN ('attesa','approvato','bloccato')),
  coordinatore INTEGER NOT NULL DEFAULT 0,
  tentativi INTEGER NOT NULL DEFAULT 0,
  ultimo_tentativo INTEGER NOT NULL DEFAULT 0,
  creato INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS iscrizioni (
  endpoint TEXT PRIMARY KEY,
  utente_id INTEGER NOT NULL REFERENCES utenti(id),
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS segnalazioni (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  utente_id INTEGER NOT NULL REFERENCES utenti(id),
  tipo TEXT NOT NULL,
  zona TEXT NOT NULL,
  luogo TEXT NOT NULL DEFAULT '',
  descrizione TEXT NOT NULL,
  lat REAL,
  lon REAL,
  maps_url TEXT NOT NULL DEFAULT '',
  modificato INTEGER,
  creato INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS allegati (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  segnalazione_id INTEGER NOT NULL,
  mime TEXT NOT NULL,
  chiave TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_allegati ON allegati(segnalazione_id);
CREATE INDEX IF NOT EXISTS idx_segnalazioni_creato ON segnalazioni(creato);
