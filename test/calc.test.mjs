// Test dei calcoli della scheda "Conviene".  Avvio:  node test/calc.test.mjs
import assert from 'node:assert/strict';
import { normalizza, centesimiDaTesto, euro, prezzoMinimo, calcolaConviene } from '../calc.js';

let ok = 0;
function test(nome, fn) { fn(); ok++; console.log('  ok  ' + nome); }

const negozi = [
  { id: 'deco', nome: 'Decò' },
  { id: 'eurospin', nome: 'Eurospin' },
  { id: 'md', nome: 'MD' }
];

test('normalizza nomi', () => {
  assert.equal(normalizza('  Latte   Intero '), 'latte intero');
  assert.equal(normalizza('Caffè'), 'caffe');
  assert.equal(normalizza('CAFFE'), 'caffe');
});

test('lettura prezzi scritti a mano', () => {
  assert.equal(centesimiDaTesto('1,29'), 129);
  assert.equal(centesimiDaTesto('1.29'), 129);
  assert.equal(centesimiDaTesto('€ 2'), 200);
  assert.equal(centesimiDaTesto('0,1'), 10);
  assert.equal(centesimiDaTesto(''), null);
  assert.equal(centesimiDaTesto('abc'), null);
  assert.equal(centesimiDaTesto('1,299'), null);
  assert.equal(centesimiDaTesto('0'), null);
  assert.equal(euro(525), '5,25 €');
  assert.equal(euro(5), '0,05 €');
});

test('a parità di prezzo vince il negozio più vicino', () => {
  const b = prezzoMinimo({ eurospin: 100, deco: 100 }, negozi);
  assert.equal(b.negozio.id, 'deco');
  assert.equal(prezzoMinimo({}, negozi), null);
  assert.equal(prezzoMinimo({ negozioCancellato: 50 }, negozi), null);
});

test('esempio completo', () => {
  const articoli = [
    { id: '1', nome: 'Latte', qta: 2 },
    { id: '2', nome: 'Pasta', qta: 3 },
    { id: '3', nome: 'Pane', qta: 1 },
    { id: '4', nome: 'Olio', qta: 1 }
  ];
  const prezzi = {
    latte: { deco: 129, eurospin: 99, md: 109 },
    pasta: { deco: 89, eurospin: 79, md: 69 },
    pane:  { deco: 150, md: 120 }
  };
  const r = calcolaConviene(articoli, prezzi, negozi);
  // Latte 2×0,99 (Eurospin) + Pasta 3×0,69 (MD) + Pane 1×1,20 (MD)
  assert.equal(r.totale, 198 + 207 + 120);           // 5,25 €
  assert.deepEqual(r.perNegozio.map(g => [g.negozio.id, g.subtotale]),
    [['eurospin', 198], ['md', 327]]);
  assert.deepEqual(r.singolo.map(s => [s.negozio.id, s.coperti, s.totale, s.completo]), [
    ['deco', 3, 258 + 267 + 150, true],              // 6,75 €
    ['eurospin', 2, 198 + 237, false],               // 4,35 € ma manca il pane
    ['md', 3, 218 + 207 + 120, true]                 // 5,45 €
  ]);
  assert.equal(r.migliore.negozio.id, 'md');
  assert.equal(r.risparmio, 20);                     // 0,20 €
  assert.deepEqual(r.senzaPrezzo.map(a => a.nome), ['Olio']);
  console.log('      totale ' + euro(r.totale) + ', miglior negozio singolo ' +
    r.migliore.negozio.nome + ' ' + euro(r.migliore.totale) + ', risparmio ' + euro(r.risparmio));
});

test('nessun negozio ha tutto', () => {
  const r = calcolaConviene(
    [{ nome: 'Uova', qta: 1 }, { nome: 'Riso', qta: 2 }],
    { uova: { deco: 250 }, riso: { md: 180 } }, negozi);
  assert.equal(r.totale, 250 + 360);
  assert.equal(r.migliore, null);
  assert.equal(r.risparmio, null);
});

test('stesso articolo con maiuscole e accenti diversi usa lo stesso prezzo', () => {
  const r = calcolaConviene([{ nome: 'CAFFÈ', qta: 2 }], { caffe: { md: 299 } }, negozi);
  assert.equal(r.totale, 598);
});

test('nessun prezzo', () => {
  const r = calcolaConviene([{ nome: 'Sale', qta: 1 }], {}, negozi);
  assert.equal(r.totale, 0);
  assert.equal(r.migliore, null);
  assert.equal(r.senzaPrezzo.length, 1);
  assert.equal(r.singolo.every(s => !s.completo), true);
});

console.log(`\n${ok} test superati.`);
