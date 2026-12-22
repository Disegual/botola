# Attribution e licenze

Questo bot è un'implementazione pulita, scritta da zero per r/VintedItalia.
**Nessun codice è stato copiato** dalle app che assorbe: di ciascuna è
stato studiato il comportamento osservabile (settings, descrizione,
funzionalità) e, dove il sorgente è pubblico, la documentazione.

## Discord-Bridge — reimplementazione clean-room

Il repo di Discord-Bridge presenta un conflitto di licenza (AGPL-3.0 in
`LICENSE.txt`, BSD-3-Clause in `package.json`). Per questo il modulo feed
Discord di questo bot è una **reimplementazione clean-room** del
comportamento (feed per evento verso webhook), senza alcun codice,
struttura o testo ripreso da quel progetto.

## Spotlight (vertesela) — BSD-3-Clause

La funzione commenti in evidenza è ispirata a Spotlight di vertesela
(https://github.com/vertesela/devvit-spotlight-app), licenza BSD-3-Clause.
Implementazione propria, con comportamento diverso: solo moderatori e
più commenti di più persone nello stesso post. Nessun codice copiato.

## App con sorgente pubblico consultato (comportamento/documentazione)

Licenza BSD-3-Clause verificata per: Admin Tattler (shiruken), Comment Mop
/ comment-nuke, Evasion Guard, Hive Protector, Subreddit Statistics
(fsvreddit), Press App e Spotlight (vertesela), Subscriber Goal
(Alan-Foster). Il riuso di codice BSD-3 sarebbe consentito con
attribuzione, ma in v1 non è stato riusato codice: solo comportamento
reimplementato in stile proprio.

Licenze non ancora riverificate (trattate come "tutti i diritti riservati",
solo comportamento reimplementato): Modmail Assistant, Modmail Automator,
Modmail Quick User Summary, Modmail To Discord or Slack, Modqueue Pruner,
Modqueue Tools and Alerts. Prima di eventuale riuso di codice in v2/v3 va
riletto il file LICENSE di ciascun repo.

Le altre app assorbite non hanno sorgente pubblico attribuibile: anche per
loro è stato reimplementato solo il comportamento.

## Fuori dal piano

Automod Neo e Bot Bouncer restano installati a parte e non fanno parte
di questo progetto.
