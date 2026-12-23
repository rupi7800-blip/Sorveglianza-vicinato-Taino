# Regole di consumo e ruoli

- Sonnet gestisce la sessione principale: scrive codice e corregge bug.
- Ricerche nel repository, grep e test vanno ai sotto-agenti Haiku 5.5 (`search`, `grep`, `audit`),
  anche in parallelo, per mantenere il contesto principale snello.
- `audit` lavora in worktree isolato, così non tocca il branch di lavoro.
- Opus (`advisor`) è in stand-by: lo si invoca solo per decisioni chiave e per la firma finale dei diff.
  Non sprecare il suo contesto su lavoro di routine.
- Scelte rapide e deterministiche (scelta tool, percorso, retry) le decide direttamente Sonnet, senza sotto-agenti.
- Compattazione automatica a 400k token (equivale a `/autocompact 400k`): è impostata in
  `.claude/settings.json` con `autoCompactWindow`. Vale solo in Claude Code.

# Licenza d'uso privato (obbligatoria)

- Tutti i progetti di Roberto (utente GitHub rupi7800-blip) sono coperti dalla licenza `LICENSE` di questo repository
  (IstruzioniClaude è la copia originale): solo uso privato; si può copiare, modificare e migliorare solo per uso
  personale; vietato condividere o commercializzare senza autorizzazione scritta di Roberto; l'autore va sempre citato
  con il nome utente GitHub «rupi7800-blip» (mai con nome e cognome).
- Ogni nuovo progetto deve avere `LICENSE` nella radice, copiato da IstruzioniClaude **senza modificarlo**.
  Se il progetto è derivato da codice di terzi, non sovrascrivere la loro licenza: fermarsi e chiedere a Roberto.
- Appena la licenza è inserita, confermare a Roberto in una riga: «Licenza ricevuta e inserita in <progetto>».
- Non modificare, sostituire né togliere `LICENSE` senza richiesta esplicita di Roberto.
