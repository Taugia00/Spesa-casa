# Spesa di casa

Lista della spesa condivisa in tempo reale, per due coinquilini.
Sito statico (HTML, CSS e JavaScript, senza build) su GitHub Pages, con dati su Firebase Firestore.

## File

| File | A cosa serve |
|---|---|
| `index.html` | La pagina |
| `style.css` | L'aspetto (tema chiaro e scuro automatici) |
| `app.js` | Logica: liste, preferiti, prezzi, Firebase |
| `calc.js` | Calcoli della scheda "Conviene" (funzioni pure) |
| `firestore.rules` | Regole di sicurezza del database |
| `manifest.webmanifest`, `icons/` | Installazione sulla schermata Home |
| `test/calc.test.mjs` | Test dei calcoli: `node test/calc.test.mjs` |

## Codice casa

I dati stanno in `case/{codiceCasa}/...` su Firestore. Il codice casa (16-64 caratteri)
va messo nell'indirizzo dopo `#` la prima volta: `https://…/spesa-casa/#CODICE`.
Il sito lo ricorda sul dispositivo. **Non scrivere il codice casa in questo repository**:
è pubblico.

## Sicurezza

- La configurazione web di Firebase in `app.js` non è segreta (serve al browser).
- Le regole permettono lettura e scrittura solo a utenti autenticati (accesso anonimo),
  solo sotto `case/{codice}/{articoli|prezzi|preferiti|negozi}/{id}` e con un codice valido.
  L'elenco delle case non è leggibile.
- Per pubblicare le regole: Console Firebase → Firestore → Regole, oppure
  `npx firebase-tools deploy --only firestore:rules`.

## Prezzi

Solo quelli inseriti a mano, in centesimi, per nome normalizzato dell'articolo
(`prezzi/{n_nome}` con la mappa `p: { idNegozio: centesimi }`).
