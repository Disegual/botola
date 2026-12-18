# BoToLa — bot unico per r/VintedItalia

Un'unica app Devvit Web che assorbe, a fasi, le app di moderazione oggi
installate su r/VintedItalia. Nome: **BoToLa** (slug Devvit `botolabot`:
`botola` era già preso; il repo GitHub resta Disegual/botola).

**Stato: v1 pronta per la pubblicazione unlisted, non installata su r/VintedItalia.**
Tutti i moduli partono OFF: l'installazione e l'attivazione in shadow/live
sono passi separati, decisi dai moderatori. Automod Neo e Bot Bouncer
restano installati a parte e non vengono sostituiti da questa app.

## Eccezioni confermate (fuori dal piano)

Due app **restano installate a parte**
e non vengono assorbite:

- **Automod Neo** — escluso fin dall'inizio.
- **Bot Bouncer** — resta installato a parte come Automod Neo: la sua
  classificazione bot è una rete/lista condivisa centrale (r/BotBouncer)
  non replicabile da un bot locale.

Inventario di partenza: 34 app installate → **32 da assorbire** in questo
bot, 2 fuori (sopra).

## Sicurezza di transizione: off / shadow / live

Ogni modulo ha una modalità nelle settings (gruppi in italiano):

- **off** (default per tutto): il modulo non fa nulla;
- **shadow**: registra in Redis/log cosa *avrebbe* fatto, nessuna azione
  esterna visibile — si consulta dal menu mod **Shadow log**;
- **live**: agisce davvero.

Il **Core** è l'interruttore generale: core `off` = tutto fermo,
core `shadow` = nessun modulo può agire davvero, core `live` = valgono le
modalità dei singoli moduli. Health check e shadow log restano sempre
consultabili dai moderatori (menu subreddit, solo mod).

Regola di cutover: mai due sistemi live sullo stesso feed/azione. Prima si
spegne la vecchia app/feed, poi si accende il modulo gemello, dopo un
periodo in shadow con confronto delle azioni registrate.

Altre protezioni: idempotenza Redis per azione (i trigger Devvit possono
arrivare duplicati), chiavi con prefisso modulo, azioni manuali solo da
menu moderatore con form e conferma esplicita.

## Moduli v1 (implementati)

| Modulo | Cosa fa | Assorbe |
|---|---|---|
| Feed Discord | Un'unica coda notifiche con webhook per feed: Nuovi post pubblici, Rimozioni, Report, Modifiche, ModLog, Attività mod, Possibili abusi mod, Modmail. Embed puliti, niente ping di default (ping solo se configurato), retry con backoff su errore webhook, deduplica eventi. | Discord-Bridge (feed usati, clean-room), Modmail To Discord or Slack |
| Admin Tattler core | Rileva azioni di Admin Reddit via `onModAction` (attore non moderatore del sub), notifica modmail e/o Discord con testo originale dalla cache contenuti, conteggio azioni admin per utente, mod note opzionale, **Protect Mod Removals** (ri-rimuove ciò che un Admin riapprova dopo rimozione mod, entro finestra configurabile). | Admin Tattler |
| Lock Removed Posts | Lock post rimossi/spam/cancellati, unlock se approvati, lock commenti rimossi. Da trigger delete e da modlog (`lockRemovedReadLogs`). | Lock Removed Posts |
| Comment Sort | Ordinamento suggerito sui nuovi post via `post.setSuggestedCommentSort()`, **default Q&A (Live) su tutti i nuovi post** come l'app attuale (non configurabile); da noi resta configurabile, filtro flair opzionale. | Comment Sort |
| Pinned Thread Archiver | Semantica reale recuperata, **non a età**: i thread pinnati con flair esatto `MegaThread, Megathread, megathread, MEGATHREAD` o titolo contenente `[MegaThread]` vengono **bloccati quando non sono più pinnati** e **sbloccati se tornano pinnati** (`unlockWhenPinned` ON, `archiveAllPinnedThreads` OFF). Tracking sticky da modlog/highlight; mai lock a freddo su thread mai visti pinnati. Età massima solo opzione aggiuntiva nostra, OFF di default (`stickyMaxAgeDays=0`). | Pinned Thread Archiver |
| Reports Prioritizer | Su report post/commento, match keyword italiane configurabili sul motivo (default: truffa/truffe, scam, spam, insulti, offese, vietati, phishing, doxxing, dati personali, minacce, molestie, link sospetto, fuori piattaforma, account rubato), notifica modmail e/o Discord con deduplica/cooldown. | Reports Prioritizer |
| Azioni mod manuali | Menu post/commento (solo mod) + form con conferma: **Comment Mop** (rimozione/lock in massa sotto post o commento, skip distinguished/già moderati, limite per lotto con continuazione via scheduler e report finale in modmail), **Voce dei mod / risposta ufficiale** unificata (commento ufficiale con pin/lock/distinguish, senza rimozione), **Rapid Remover** (header/footer italiani esatti recuperati con placeholder `{{author}}/{{subreddit}}/{{kind}}`, lock post/commento rimosso ON di default, **motivi nativi del subreddit** nel form via API Devvit `getRemovalReasons()` con fallback `Nessuno` e testo libero con precedenza, commento sticky bloccato, messaggio all'autore opzionale). | Comment Mop, Voice of mods, Reason without Removal, Rapid Remover |
| Health / Shadow log | Menu subreddit mod: stato moduli (off/shadow/live), ultimo trigger, ultimo errore; ultime azioni shadow registrate. | — (nuovo) |

Cache contenuti minima: snapshot leggero (autore, titolo, corpo troncato,
permalink) da `onPostCreate`/`onCommentCreate`, usato per feed Modifiche
(il `previousBody` dei trigger è vuoto) e per il testo originale in Admin
Tattler. Cancellazione dell'autore = purge immediata dalla cache; rimozione
mod/admin = snapshot marcato con TTL breve (default 7 giorni), usato solo
per notifiche ai mod, poi scade.

## Moduli predisposti (settings presenti, logica v2/v3)

Gruppi settings già dichiarati con modalità OFF: modqueue (Pruner/Tools),
modmail (Automator YAML / Assistant / User Summary), anti-bot
(Evasion Guard / Hive Protector), community (statistiche/status/goal).
In v1 questi moduli non agiscono; in shadow il trigger modmail registra
soltanto che il modulo v2 non è ancora implementato.

## Mappa completa: 32 app da assorbire → modulo/fase

| App attuale | Modulo nel bot unico | Fase |
|---|---|---|
| Discord-Bridge | Feed Discord (clean-room, vedi ATTRIBUTION.md). Da copiare campo-per-campo dalle settings attuali: 72 tipi azione modlog selezionati, 24 tipi abusi, JSON italiani ban/mute/unmute, traduzioni override etichette embed, colori embed per evento | v1 (feed) / rifinitura campo-per-campo |
| Modmail To Discord or Slack | Feed Discord · Modmail | v1 |
| Admin Tattler | Admin Tattler core | v1 |
| Comment Mop | Azioni manuali · Mop | v1 |
| Rapid Remover | Azioni manuali · Rapid Remover | v1 |
| Reason without Removal | Azioni manuali · Voce dei mod | v1 |
| Voice of mods | Azioni manuali · Voce dei mod | v1 |
| Lock Removed Posts | Contenuti · Lock Removed | v1 |
| Comment Sort | Contenuti · Comment Sort | v1 |
| Pinned Thread Archiver | Contenuti · Sticky Archiver | v1 |
| Reports Prioritizer | Modqueue · Reports Prioritizer | v1 |
| Evasion Guard | Anti-bot · Evasion | v2 |
| Hive Protector | Anti-bot · Hive. ⚠️ Discrepanza da verificare sul codice in v2: la Directory parla di "rete Hive", l'analisi del repo indica check locale su history utente; soglie confidenza/azioni/esenzioni da copiare dalle settings | v2 |
| Modmail Automator | Modmail · Automator YAML: YAML italiano completo recuperato (wiki `automodmailrules`, 8 regole). Check: subject+body/body/subject `includes`+`regex`, author `account_age`, author `is_banned`; azioni: `archive`, `reply`. Verificare indentazione esatta sulla wiki prima del riuso letterale | v2 |
| Modmail Assistant | Modmail · Assistant | v2 |
| Modmail Quick User Summary | Modmail · User Summary | v2 |
| Modqueue Pruner | Modqueue · Pruner | v2 |
| Modqueue Tools and Alerts | Modqueue · Tools/Alerts | v2 |
| Comment Cap on Posts | Contenuti · Comment Cap (oggi OFF) | v2 |
| Downvote Delete | Contenuti · Downvote (polling): soglie separate post/commenti, controllo periodico | v2 |
| NegativeReports | Modqueue · NegativeReports: segnala contenuti con report negativi ripetuti | v2 |
| Remove Macro | Azioni manuali · Purge utente a lotti | v2 |
| Review Notifier | Modqueue · Review Notifier: testi italiani con placeholder recuperati; chiave Automod Neo vuota (integrazione inattiva) | v2 |
| Warning Track | Azioni manuali · Warning (storico non migrabile). 4 template italiani recuperati con `{{author}}/{{subreddit}}/{{warnings}}/{{rule}}`; typo nel template commento ban: `{{ruledesc}` con una graffa sola, da correggere/non replicare alla cieca. Soglie ban temporaneo/permanente in settings | v2 |
| Press App | Community · Post/commenti ufficiali | v3 |
| Spotlight | Community · Spotlight | v3 |
| Subreddit Statistics | Community · Statistiche wiki | v3 |
| 🚦 Subreddit Status | Community · Status | v3 |
| Subscriber Goal | Community · Goal (custom post) | v3 |
| 📈 Subscriber Sidebar | Community · Sidebar widget (API da verificare) | v3 |
| Mod Recruit | Community · Candidature mod: nessuna settings, tutto in custom post/dashboard (form 10 tipi domanda, auto-screening età/karma, voti mod, export, inviti mod, notifiche Discord) | v3 |
| Mobile Markdown | Community · Markdown: creazione post/commenti in Markdown da menu "..." (niente modifiche a contenuti altrui), `requirePostFlair` e altezze righe configurabili | v3 |

Fuori dal piano (restano installate a parte, decisione confermata):
**Automod Neo**, **Bot Bouncer**.

## Settings

78 settings in 7 gruppi italiani: Core, Notifiche Discord, Azioni mod
manuali, Contenuti, Modqueue e modmail, Anti-bot (v2), Community (v3).
Tutti i moduli partono **OFF**.

⚠️ I webhook Discord nelle settings subreddit **non sono segreti**: chi ha
accesso alla pagina settings del bot li vede tutti in un posto solo (è così
anche per le app attuali). Valutare rotazione dei webhook a fine migrazione
e limitare chi accede alle settings.

I webhook devono essere `https://discord.com/api/webhooks/…`: un vecchio
webhook `discordapp.com` va riscritto con host `discord.com` (stessi
id/token), perché l'unico dominio fetch dichiarato è `discord.com`.

Header/footer Rapid Remover sono i **testi italiani esatti recuperati**
dalle settings dell'app attuale il 2026-12-16 (il `^` finale in più del
FooterExisting, probabile typo, **non** è replicato). Placeholder
supportati: `{{author}}`, `{{subreddit}}`, `{{kind}}` (`post`/`commento`),
più i legacy `{username}`, `{subreddit}`, `{permalink}`.

Rapid Remover come l'app attuale: `lockRemoved`/`lockRemovedComments`
ON di default nelle settings del modulo (il modulo azioni manuali resta
OFF finché non viene acceso), `useExistingRemovalReasons` ON con motivi
app vuoti — l'API Devvit espone i saved removal reasons nativi
(`Subreddit.getRemovalReasons()` → `{id, title, message}`), quindi il
form li propone in un select; testo libero del mod ha precedenza,
fallback `Nessuno`, messaggio come commento sticky bloccato. Differenza
nota residua: la scelta avviene nel nostro form, non nel flusso nativo
di rimozione Reddit, e il motivo nativo non viene registrato come
removal reason ufficiale del contenuto.

## Fetch Domains

- `discord.com` — unico dominio esterno contattato, solo per inviare
  notifiche di moderazione ai webhook Discord che i moderatori stessi
  configurano nelle settings dell'app (feed nuovi post, rimozioni,
  report, modifiche, modlog, attività mod, possibili abusi, modmail).
  Se nessun webhook è configurato, o i moduli sono OFF/shadow, nessuna
  richiesta esterna viene inviata. Le notifiche possono includere
  username, titolo, anteprima del testo e link Reddit del contenuto
  segnalato. Nessun altro dominio o servizio esterno viene contattato,
  nessun dato viene venduto o usato per pubblicità o tracciamento.
  Dettagli in [PRIVACY.md](PRIVACY.md) e [TERMS.md](TERMS.md).

## Limiti noti scoperti in v1

- Il payload `onModAction` non espone il motivo di rimozione: "lock
  commenti rimossi con motivo" diventa lock per ogni rimozione mod/admin.
- `previousBody` nei trigger di modifica è vuoto: il feed Modifiche usa la
  cache contenuti; contenuti pre-installazione non hanno "prima".
- Identità mod/admin nei payload possono essere mascherate: Admin Tattler
  confronta l'attore con la lista moderatori (cachata 1h); senza lista non
  segnala (niente falsi positivi) — da verificare in playtest quanto si
  vede davvero.
- Comment Sort: l'app attuale non ha settings e applica **Q&A (Live)** a
  tutti i nuovi post; default allineato a `QA`, configurabilità nostra
  mantenuta.
- Pinned Thread Archiver: il tracking parte da modlog sticky/unsticky e
  highlight correnti; un megathread pinnato prima dell'installazione e
  mai visto pinnato dal bot non viene lockato a freddo al primo unpin se
  non è negli highlight al momento del controllo scheduler.
- Discord-Bridge: feed v1 presenti, ma liste 72 azioni modlog / 24 abusi,
  JSON ban/mute/unmute, traduzioni e colori embed vanno ancora copiati
  campo-per-campo dalle settings attuali prima del cutover del feed.
- Hive Protector: discrepanza Directory ("rete Hive") vs analisi repo
  (check locale su history) da verificare sul codice in v2 prima di
  promettere parità.
- I messaggi Discord già inviati dalle vecchie app non vengono aggiornati
  (stato message-ID non migrabile); gli storici Redis delle vecchie app
  (warning, statistiche, cache) ripartono da zero.
- Toast menu: health/shadow log sono riassunti testuali (niente UI custom
  in v1).

## Evidenze settings recuperate (2026-12-16)

Fonte: settings reali delle app attuali, sola lettura. Allineamenti già
applicati in v1: Comment Sort Q&A, header/footer e lock/motivi nativi
Rapid Remover, semantica MegaThread del Pinned Thread Archiver.

Da usare nelle fasi successive:

- **Modmail Automator (v2)**: YAML completo, 8 regole (spam nuovo
  utente <1 giorno → archive; bannato che spamma → archive; truffe →
  reply anti-truffa; richieste generiche → reply presa in carico; ban
  appeal → reply; grazie/risolto → archive; test/prova → archive;
  catch-all → reply generica). Check `includes`/`regex` su
  subject/body, `account_age`, `is_banned`; azioni `archive`/`reply`
  soltanto: il motore v2 può implementare solo questi check/azioni.
- **Discord-Bridge (rifinitura v1)**: webhook attivi Public New Posts,
  Removals, Reports, Edits, ModLog (72 azioni), Mod Activity, Abuse
  (24 tipi, stesso canale Mod Activity); vuoti New Posts mod, ModQueue,
  Modmail. JSON italiani ban/mute/unmute, traduzioni e colori da
  copiare campo-per-campo.
- **Warning Track (v2)**: typo `{{ruledesc}` (una graffa) nel template
  commento ban.
- **Mobile Markdown (v3)**: creazione post/commenti Markdown da menu,
  non modifica.
- **Mod Recruit (v3)**: custom post/dashboard, nessuna settings.
- **Hive Protector (v2)**: verificare rete vs check locale sul codice.

## Sviluppo

```bash
npm install
npm test        # typecheck + lint + unit test + check-config + build
```

Stack: Devvit Web `@devvit/web` 0.15.8, Vite, ESLint, test `node --test`
sulla logica pura (`src/core/`). `scripts/check-config.mjs` verifica che
settings/default/endpoint di `devvit.json` e codice coincidano e che ogni
modulo parta OFF.

Pubblicazione e installazione sono passi separati: la pubblicazione
unlisted non installa l'app in nessuna community. Prima dell'eventuale
installazione su r/VintedItalia vanno verificati review Reddit, permessi
moderatore pieni e attivazione graduale dei moduli in shadow.

## Changelog

### Unreleased

- Nome: **BoToLa** (slug Devvit `botolabot`, scelto perché `botola` era
  già preso; repo GitHub Disegual/botola).
- v1: dispatcher trigger con ordine moduli definito, modalità
  off/shadow/live per modulo con interruttore core, idempotenza Redis,
  coda Discord unica (8 feed), Admin Tattler core con Protect Mod
  Removals, Lock Removed Posts, Comment Sort, Pinned Thread Archiver,
  Reports Prioritizer, azioni manuali Mop/Voce dei mod/Rapid Remover con
  form e conferma, health check e shadow log da menu mod.
- Settings predisposte v2/v3 (modqueue, modmail, anti-bot, community),
  tutte OFF.
- Allineamento settings reali recuperate (2026-12-16): Comment Sort
  default **Q&A (Live)** su tutti i nuovi post; Rapid Remover con
  header/footer italiani esatti (`{{author}}/{{subreddit}}/{{kind}}`,
  senza typo `^` finale), `lockRemoved`/`lockRemovedComments` ON,
  motivi nativi del subreddit nel form via `getRemovalReasons()` con
  fallback `Nessuno`; Pinned Thread Archiver riallineato alla semantica
  MegaThread (lock a unpin, unlock a re-pin, flair/titolo esatti, età
  solo opzione OFF). README/mappa aggiornati con evidenze v2/v3
  (YAML Modmail Automator 8 regole, Discord-Bridge 72/24 + JSON/
  traduzioni/colori, typo Warning Track, Mobile Markdown da menu,
  Mod Recruit custom post, discrepanza Hive da verificare).
- Bot Bouncer e Automod Neo fuori dal piano: 32 app da assorbire.
