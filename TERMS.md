# Terms of Use — BoToLa

Ultimo aggiornamento: 2026-12-16.

BoToLa è un'app Devvit di moderazione per r/VintedItalia,
installata e configurata dai moderatori della community. Usando la
community accetti che l'app possa, secondo la configurazione scelta dai
moderatori:

- registrare eventi di moderazione (post, commenti, report, azioni del
  modlog, modmail) e inviare notifiche ai moderatori, anche su canali
  Discord da loro configurati;
- eseguire azioni di moderazione configurate dai moderatori, come lock di
  contenuti rimossi, ordinamento suggerito dei commenti, archiviazione di
  thread pinnati scaduti e azioni manuali avviate dai moderatori;
- conservare temporaneamente in Redis (storage dell'app su Reddit)
  snapshot limitati di contenuti pubblici per finalità di moderazione,
  con scadenza automatica e rimozione alla cancellazione da parte
  dell'autore.

L'app effettua richieste HTTP in uscita **solo verso discord.com**, per
consegnare notifiche ai webhook Discord configurati dai moderatori.
Nessun altro servizio esterno viene contattato.

L'app è fornita "così com'è", senza garanzie. Le decisioni di moderazione
restano dei moderatori di r/VintedItalia: per appelli e chiarimenti usa la
modmail della community.

L'uso dell'app è soggetto alle regole di Reddit e ai Devvit Rules.
