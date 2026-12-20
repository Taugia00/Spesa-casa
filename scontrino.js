// scontrino.js — funzioni pure per capire il testo letto da uno scontrino.
// Niente Firebase, niente DOM: si provano con  node test/scontrino.test.mjs
// Prezzi sempre in centesimi interi.

import { normalizza } from './calc.js';

// Parole delle righe che NON sono articoli
var RIGA_DA_SALTARE = /\b(SUBTOT\w*|CONTANT\w*|RESTO|PAGAMENTO|PAGATO|BANCOMAT|CARTA DI CREDITO|CARTA DI DEBITO|ELETTRONIC\w*|IVA|IMPONIBILE|IMPOSTA|SCONTRINO|DOCUMENTO|ARROTONDAMENTO|PUNTI|SALDO|RISCOSSO|DI CUI|CORRISPETTIVO|TOT\.?\s*ART\w*|NUMERO|N\.\s*ART\w*|P\.?\s*IVA|EURO)\b/i;
var RIGA_TOTALE = /^\s*(TOTALE|TOTALE COMPLESSIVO|IMPORTO PAGATO)\b/i;
var RIGA_SCONTO = /\b(SCONTO|SC\.|PROMO|OFFERTA|RIDUZIONE|BUONO)\b/i;

// Corregge gli errori tipici della lettura dentro un numero: O->0, l/I->1, S->5
function sistemaNumero(s) {
  return s.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1').replace(/S/g, '5').replace(/\s/g, '');
}

function centesimi(s) {
  var t = sistemaNumero(s).replace(',', '.');
  var n = parseFloat(t);
  return isNaN(n) ? null : Math.round(n * 100);
}

// "LATTE PS UHT 1L" -> "Latte ps uht 1l"
export function nomePulito(s) {
  var t = String(s)
    .replace(/^[\s*#>.\-]+/, '')            // simboli all'inizio
    .replace(/\s+\d{1,2}\s?%\s*$/, '')       // aliquota IVA in fondo (4% 10% 22%)
    .replace(/\s+[A-Z]\s*$/, '')             // lettera del reparto IVA in fondo
    .replace(/\s{2,}/g, ' ')
    .trim();
  t = t.toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// Prezzo alla fine della riga: "LATTE PS   1,98 B"  "PANE 1.20€"  "SCONTO -0,50"
var PREZZO_FINE = /^(.*?)\s+(-?\s?[0-9OolI|S]{1,4}\s?[,.]\s?[0-9OolI|S]{2})\s*(?:€|EUR)?\s*(?:[A-Z]{1,2}|\d{1,2}\s?%|\*)?\s*$/;
// Riga della quantità: "2 x 0,99"  "3 X 1,50   4,50"
var QUANTITA = /^\s*(\d{1,3})\s*[xX×*]\s*([0-9OolI|S]{1,4}[,.][0-9OolI|S]{2})/;
// Riga del peso: "0,456 kg x 2,99 €/kg"
var PESO = /\d+[,.]\d+\s*kg/i;

// Dal testo intero alle righe con prezzo.
// Ritorna [{ testo, nome, qta, prezzo (per confezione), totale }]
export function righeScontrino(testo) {
  var linee = String(testo || '').split(/\r?\n/).map(function (l) { return l.trim(); })
    .filter(function (l) { return l.length > 0; });
  var righe = [];
  var qtaInAttesa = null;

  for (var i = 0; i < linee.length; i++) {
    var l = linee[i];
    if (RIGA_TOTALE.test(l)) break;                 // dopo il totale non ci sono più articoli

    var q = l.match(QUANTITA);
    if (q && !PESO.test(l)) {
      var qta = parseInt(q[1], 10);
      var unit = centesimi(q[2]);
      var prec = righe[righe.length - 1];
      // La riga "2 x 0,99" può stare sotto l'articolo...
      if (prec && prec.qta === 1 && Math.abs(prec.totale - qta * unit) <= 1) {
        prec.qta = qta; prec.prezzo = unit;
        qtaInAttesa = null;
      } else {
        // ...oppure sopra
        qtaInAttesa = { qta: qta, prezzo: unit };
      }
      continue;
    }
    if (PESO.test(l)) continue;

    var m = l.match(PREZZO_FINE);
    if (!m) continue;
    var nomeGrezzo = m[1].trim().replace(/\s+\d{1,2}\s?%$/, '').trim();   // senza l'aliquota IVA
    var importo = centesimi(m[2]);
    if (importo === null) continue;

    if (RIGA_SCONTO.test(nomeGrezzo) || importo < 0) {
      // Lo sconto si toglie dall'articolo precedente
      var p = righe[righe.length - 1];
      if (p) {
        p.totale -= Math.abs(importo);
        p.prezzo = Math.round(p.totale / p.qta);
        p.sconto = true;
      }
      continue;
    }
    if (RIGA_DA_SALTARE.test(nomeGrezzo)) continue;
    if ((nomeGrezzo.match(/[A-Za-zÀ-ÿ]/g) || []).length < 2) continue;   // serve un nome vero
    if (importo <= 0 || importo > 50000) continue;

    var riga = { testo: nomeGrezzo, nome: nomePulito(nomeGrezzo), qta: 1, prezzo: importo, totale: importo };
    if (qtaInAttesa && Math.abs(qtaInAttesa.qta * qtaInAttesa.prezzo - importo) <= 1) {
      riga.qta = qtaInAttesa.qta;
      riga.prezzo = qtaInAttesa.prezzo;
    }
    qtaInAttesa = null;
    righe.push(riga);
  }
  return righe;
}

// Il TOTALE stampato sullo scontrino (in centesimi), o null se non si legge
export function totaleScontrino(testo) {
  var linee = String(testo || '').split(/\r?\n/);
  for (var i = 0; i < linee.length; i++) {
    if (!RIGA_TOTALE.test(linee[i])) continue;
    var m = linee[i].match(/(-?[0-9OolI|S]{1,4}\s?[,.]\s?[0-9OolI|S]{2})\s*(?:€|EUR)?\s*$/);
    if (m) return centesimi(m[1]);
  }
  return null;
}

// Cerca il nome del supermercato nelle prime righe. negozi: [{id, nome}]
export function riconosciNegozio(testo, negozi) {
  var testa = ' ' + normalizza(String(testo || '').split(/\r?\n/).slice(0, 12).join(' '))
    .replace(/[^a-z0-9]+/g, ' ') + ' ';
  for (var i = 0; i < negozi.length; i++) {
    var n = normalizza(negozi[i].nome).replace(/[^a-z0-9]+/g, ' ').trim();
    if (!n) continue;
    if (testa.indexOf(' ' + n + ' ') >= 0) return negozi[i].id;
    var prima = n.split(' ')[0];
    if (prima.length >= 2 && testa.indexOf(' ' + prima + ' ') >= 0) return negozi[i].id;
  }
  return null;
}

// Prova a capire a quale articolo noto corrisponde una riga dello scontrino.
// noti: { nomeNormalizzato: nome } ; alias: { rigaNormalizzata: nomeNormalizzato }
// Ritorna il nome normalizzato dell'articolo, o null.
export function indovinaArticolo(testoRiga, noti, alias) {
  var r = normalizza(testoRiga);
  if (alias && alias[r] && noti[alias[r]] !== undefined) return alias[r];
  if (alias && alias[r]) return alias[r];
  var parole = r.replace(/[^a-z ]+/g, ' ').split(' ').filter(function (p) { return p.length >= 3; });
  if (!parole.length) return null;
  var migliore = null, punti = 0;
  Object.keys(noti).forEach(function (n) {
    var pn = n.replace(/[^a-z ]+/g, ' ').split(' ').filter(function (p) { return p.length >= 3; });
    if (!pn.length) return;
    var tutte = pn.every(function (x) {
      return parole.some(function (y) { return y.indexOf(x) === 0 || x.indexOf(y) === 0; });
    });
    if (!tutte) return;
    var p = pn.length * 100 + n.length;
    if (p > punti) { punti = p; migliore = n; }
  });
  return migliore;
}

// Codice a barre valido? (EAN-8, UPC-A, EAN-13, controlla la cifra finale)
export function codiceValido(codice) {
  var c = String(codice || '').replace(/\s/g, '');
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(c)) return false;
  var cifre = c.split('').map(Number);
  var controllo = cifre.pop();
  var somma = 0;
  for (var i = cifre.length - 1, peso = 3; i >= 0; i--, peso = peso === 3 ? 1 : 3) somma += cifre[i] * peso;
  return (10 - (somma % 10)) % 10 === controllo;
}
