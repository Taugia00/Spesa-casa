// calc.js — funzioni pure (niente Firebase, niente DOM).
// Usate dal sito e dai test in test/calc.test.mjs.
// Tutti i prezzi sono in CENTESIMI interi, così i conti tornano sempre esatti.

// "  Latte  Intero " -> "latte intero" ; "Caffè" -> "caffe"
export function normalizza(nome) {
  return String(nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Id del documento Firestore per un nome normalizzato (niente "/" ammessi).
export function idDaNome(norm) {
  return 'n_' + norm.replace(/\//g, '_').slice(0, 200);
}

// "1,29" / "1.29" / "€ 2" -> 129 / 129 / 200 ; testo non valido -> null
export function centesimiDaTesto(testo) {
  var t = String(testo || '').replace(/€/g, '').replace(/\s/g, '').replace(',', '.');
  if (t === '') return null;
  if (!/^\d{1,4}(\.\d{0,2})?$/.test(t)) return null;
  var c = Math.round(parseFloat(t) * 100);
  return c > 0 ? c : null;
}

// 129 -> "1,29 €"
export function euro(cent) {
  var neg = cent < 0;
  var v = Math.abs(Math.round(cent));
  var s = Math.floor(v / 100) + ',' + String(v % 100).padStart(2, '0');
  return (neg ? '−' : '') + s + ' €';
}

// Prezzo più basso fra i negozi esistenti. A parità vince il negozio
// che viene prima in elenco (cioè il più vicino).
// prezziArticolo: { idNegozio: centesimi } ; negozi: [{id, nome}] in ordine.
export function prezzoMinimo(prezziArticolo, negozi) {
  if (!prezziArticolo) return null;
  var best = null;
  for (var i = 0; i < negozi.length; i++) {
    var p = prezziArticolo[negozi[i].id];
    if (typeof p === 'number' && p > 0 && (best === null || p < best.prezzo)) {
      best = { negozio: negozi[i], prezzo: p };
    }
  }
  return best;
}

// Il cuore della scheda "Conviene".
// articoli: [{id, nome, qta}] (solo quelli ancora da prendere)
// prezziPerNome: { nomeNormalizzato: { idNegozio: centesimi } }
// negozi: [{id, nome}] in ordine di distanza
export function calcolaConviene(articoli, prezziPerNome, negozi) {
  var conPrezzo = [];
  var senzaPrezzo = [];
  articoli.forEach(function (a) {
    var qta = a.qta > 0 ? a.qta : 1;
    var prezzi = prezziPerNome[normalizza(a.nome)] || null;
    var best = prezzoMinimo(prezzi, negozi);
    if (best) conPrezzo.push({ articolo: a, qta: qta, prezzi: prezzi, best: best });
    else senzaPrezzo.push(a);
  });

  // 1) Spesa stimata comprando ogni cosa dove costa meno
  var totale = 0;
  var gruppi = {};
  conPrezzo.forEach(function (r) {
    var riga = r.best.prezzo * r.qta;
    totale += riga;
    var id = r.best.negozio.id;
    if (!gruppi[id]) gruppi[id] = { negozio: r.best.negozio, righe: [], subtotale: 0 };
    gruppi[id].righe.push({ articolo: r.articolo, qta: r.qta, prezzo: r.best.prezzo, totale: riga });
    gruppi[id].subtotale += riga;
  });
  var perNegozio = negozi
    .filter(function (n) { return gruppi[n.id]; })
    .map(function (n) { return gruppi[n.id]; });

  // 2) "Se vai in un solo negozio"
  var singolo = negozi.map(function (n) {
    var coperti = 0, tot = 0;
    conPrezzo.forEach(function (r) {
      var p = r.prezzi[n.id];
      if (typeof p === 'number' && p > 0) { coperti++; tot += p * r.qta; }
    });
    return {
      negozio: n,
      coperti: coperti,
      totale: tot,
      completo: conPrezzo.length > 0 && coperti === conPrezzo.length
    };
  });

  // 3) Il negozio più basso fra quelli che hanno tutto
  var migliore = null;
  singolo.forEach(function (s) {
    if (s.completo && (migliore === null || s.totale < migliore.totale)) migliore = s;
  });

  return {
    totale: totale,                         // spesa stimata "spezzata"
    perNegozio: perNegozio,                 // gruppi con subtotale
    singolo: singolo,                       // tabella un solo negozio
    migliore: migliore,                     // null se nessuno ha tutto
    risparmio: migliore ? migliore.totale - totale : null,
    nConPrezzo: conPrezzo.length,
    senzaPrezzo: senzaPrezzo
  };
}
