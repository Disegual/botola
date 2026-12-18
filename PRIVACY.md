# Privacy Policy — BoToLa

Ultimo aggiornamento: 2026-12-16.

BoToLa è un'app Devvit di moderazione per r/VintedItalia. Questa
policy descrive quali dati tratta e perché.

## Dati trattati

- **Contenuti pubblici della community**: post e commenti (autore, titolo,
  testo troncato, permalink, date) ricevuti dai trigger Devvit, salvati in
  uno snapshot temporaneo in Redis (storage dell'app su Reddit) per feed
  modifiche e notifiche ai moderatori su azioni degli Admin Reddit.
  Conservazione default 30 giorni; contenuti rimossi dai moderatori/Admin
  massimo 7 giorni e solo per notifiche ai moderatori; **cancellazione da
  parte dell'autore = rimozione immediata dalla cache**.
- **Eventi di moderazione**: report (motivo), azioni del modlog, eventi
  modmail (oggetto e anteprima), usati per notifiche ai moderatori.
- **Stato operativo**: chiavi di idempotenza, log shadow delle azioni che
  il bot avrebbe eseguito, stato di salute, coda notifiche Discord,
  conteggi aggregati (es. azioni Admin per utente), lista moderatori
  cachata. Tutto in Redis dell'app, con scadenze dove applicabile.
- **Configurazione dei moderatori**: settings dell'app, inclusi webhook
  Discord inseriti dai moderatori. Le settings subreddit Devvit non sono
  segrete: sono visibili a chi ha accesso alla pagina settings dell'app.

## Condivisione

L'unico invio esterno è verso **discord.com**: notifiche di moderazione
ai webhook Discord configurati dai moderatori (possono includere autore,
titolo, anteprima del testo e link Reddit). Nessun dato viene venduto,
usato per pubblicità o inviato ad altri servizi. Nessun tracciamento
degli utenti fuori dalla community.

## Conservazione e cancellazione

Gli snapshot scadono automaticamente (TTL configurabili dai moderatori).
La cancellazione di un contenuto da parte dell'autore rimuove subito lo
snapshot corrispondente. Disinstallando l'app, i dati in Redis
dell'installazione non sono più accessibili al bot.

## Contatti

Per domande su questa policy o sulle azioni di moderazione, contatta i
moderatori di r/VintedItalia via modmail.
