// Test della lettura degli scontrini.  Avvio:  node test/scontrino.test.mjs
import assert from 'node:assert/strict';
import { righeScontrino, totaleScontrino, riconosciNegozio, indovinaArticolo, nomePulito, codiceValido } from '../scontrino.js';

// Testo uscito davvero dal lettore sulla foto di prova (vedi test/scontrino-prova.txt)
import { readFileSync } from 'node:fs';
const require_ocr = () => readFileSync(new URL('./scontrino-prova.txt', import.meta.url), 'utf8');

let ok = 0;
function test(nome, fn) { fn(); ok++; console.log('  ok  ' + nome); }
const negozi = [
  { id: 'deco', nome: 'Decò' }, { id: 'eurospin', nome: 'Eurospin' }, { id: 'carrefour', nome: 'Carrefour' },
  { id: 'ard', nome: 'ARD Discount' }, { id: 'conad', nome: 'Conad' }, { id: 'md', nome: 'MD' }, { id: 'coop', nome: 'Coop' }
];
const semplice = (righe) => righe.map(r => [r.nome, r.qta, r.prezzo, r.totale]);

test('scontrino tipo Eurospin', () => {
  const t = `EUROSPIN ITALIA S.P.A.
VIA G. LA FARINA 209 MESSINA
P.IVA 01234567890
DOCUMENTO COMMERCIALE
di vendita o prestazione
DESCRIZIONE            IVA  Prezzo(€)
LATTE PS UHT 1L        4%      1,98
  2 x 0,99
PASTA SPAGHETTI 500G   4%      0,79
CARTA IGIENICA 4 ROT  22%      1,49
SCONTO                       -0,20
BISCOTTI FROLLINI     10%      1,29
SUBTOTALE                      5,35
TOTALE COMPLESSIVO             5,35
PAGAMENTO ELETTRONICO          5,35
DI CUI IVA                     0,41`;
  assert.equal(riconosciNegozio(t, negozi), 'eurospin');
  assert.equal(totaleScontrino(t), 535);
  assert.equal(righeScontrino(t).reduce((s, r) => s + r.totale, 0), 535);   // la somma torna
  assert.deepEqual(semplice(righeScontrino(t)), [
    ['Latte ps uht 1l', 2, 99, 198],
    ['Pasta spaghetti 500g', 1, 79, 79],
    ['Carta igienica 4 rot', 1, 129, 129],   // 1,49 - 0,20 di sconto
    ['Biscotti frollini', 1, 129, 129]
  ]);
});

test('quantità scritta sopra l\'articolo, lettere IVA, euro', () => {
  const t = `MD SPA
3 X 0,69
PASTA PENNE           2,07 B
PANE COMUNE 1.20€ A
UOVA FRESCHE x6       2,49
0,456 kg x 2,99 €/kg
MELE GOLDEN           1,36
TOTALE EURO           7,12`;
  assert.equal(riconosciNegozio(t, negozi), 'md');
  assert.deepEqual(semplice(righeScontrino(t)), [
    ['Pasta penne', 3, 69, 207],
    ['Pane comune', 1, 120, 120],
    ['Uova fresche x6', 1, 249, 249],
    ['Mele golden', 1, 136, 136]
  ]);
});

test('errori di lettura tipici (O al posto di 0)', () => {
  const r = righeScontrino('OLIO EVO 1L    5,9O\nSALE FINO  O,35\nTOTALE 6,25');
  assert.deepEqual(semplice(r), [['Olio evo 1l', 1, 590, 590], ['Sale fino', 1, 35, 35]]);
});

test('testo vero letto dalla foto di prova (con errori)', () => {
  const t = require_ocr();
  const r = righeScontrino(t);
  assert.deepEqual(r.map(x => x.nome), ['Latte ps uht 1l', 'Pasta spaghetti 500g', 'Carta igienica 4 rot',
    'Biscotti frollini', 'Passata pomodoro 760g', 'Olio extravergine 1l']);
  assert.equal(r[0].qta, 2);
  assert.equal(r[0].testo, 'LATTE PS UHT 1L');            // senza "4%"
  assert.equal(totaleScontrino(t), 1273);
  // 0,79 letto come 6,79: la somma NON torna, e il sito lo segnala
  assert.notEqual(r.reduce((s, x) => s + x.totale, 0), 1273);
});

test('riconosce il negozio', () => {
  assert.equal(riconosciNegozio('CONAD SUPERSTORE\nvia ugo bassi', negozi), 'conad');
  assert.equal(riconosciNegozio('A.R.D. DISCOUNT srl', negozi), null);  // scritto con i punti: si sceglie a mano
  assert.equal(riconosciNegozio('ARD DISCOUNT', negozi), 'ard');
  assert.equal(riconosciNegozio('Supermercato DECO\'', negozi), 'deco');
  assert.equal(riconosciNegozio('NEGOZIO SCONOSCIUTO', negozi), null);
  assert.equal(riconosciNegozio('PRODOTTI COMMERCIALI', negozi), null); // "md" non dentro altre parole
});

test('collega le righe agli articoli', () => {
  const noti = { latte: 'Latte', pasta: 'Pasta', 'carta igienica': 'Carta igienica', 'latte di soia': 'Latte di soia' };
  assert.equal(indovinaArticolo('LATTE PS UHT 1L', noti, {}), 'latte');
  assert.equal(indovinaArticolo('LATTE SOIA BIO', noti, {}), 'latte di soia');    // il più preciso
  assert.equal(indovinaArticolo('CARTA IGIENICA 4 ROT', noti, {}), 'carta igienica');
  assert.equal(indovinaArticolo('BISCOTTI FROLLINI', noti, {}), null);
  assert.equal(indovinaArticolo('LAT.PS', noti, { 'lat.ps': 'latte' }), 'latte'); // ricordato da prima
});

test('nomi puliti', () => {
  assert.equal(nomePulito('*LATTE  PS 22%'), 'Latte ps');
  assert.equal(nomePulito('PANE B'), 'Pane');
});

test('codici a barre', () => {
  assert.equal(codiceValido('8000500310427'), true);   // EAN-13
  assert.equal(codiceValido('8000500310428'), false);
  assert.equal(codiceValido('96385074'), true);        // EAN-8
  assert.equal(codiceValido('036000291452'), true);    // UPC-A
  assert.equal(codiceValido('12ab'), false);
});

console.log(`\n${ok} test superati.`);
