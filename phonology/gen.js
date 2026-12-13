/* Phonology problem generator: rule library, data generator, solver check, answer checker. Needs engine.js. */
(function (root) {
  'use strict';
  var P = root.__PGcore, BY = P.BY, SEGS = P.SEGS;

  /* ================= rule library (standard SPE notation) ================= */
  // allo: works as a complementary-distribution (allophone) problem; para: works as a paradigm; vset: vowel system needed
  // shape: word-shape preferences (fcc final clusters, cc medial clusters, hia hiatus, icc initial clusters)
  var LIB = [
    { id: 'fdev', fam: 'Laryngeal', name: 'Final obstruent devoicing', r: '[−son] → [−voice] / _ #', para: 1 },
    { id: 'fsdev', fam: 'Laryngeal', name: 'Final stop devoicing', r: '[−son, −cont] → [−voice] / _ #', para: 1 },
    { id: 'asp', fam: 'Laryngeal', name: 'Word-initial aspiration', r: '[−son, −cont, −voice, −del rel] → [+spread gl] / # _', allo: 1 },
    { id: 'asp2', fam: 'Laryngeal', name: 'Prevocalic aspiration', r: '[−son, −cont, −voice, −del rel] → [+spread gl] / _ V', allo: 1 },
    { id: 'ivv', fam: 'Laryngeal', name: 'Intervocalic voicing', r: '[−son, +cons, −voice] → [+voice] / V _ V', para: 1 },
    { id: 'pnv', fam: 'Laryngeal', name: 'Postnasal voicing', r: '[−son] → [+voice] / [+nasal] _', para: 1, shape: { cc: 0.6 } },
    { id: 'vasm', fam: 'Assimilation', name: 'Regressive voicing assimilation', r: '[−son] → [αvoice] / _ [−son, αvoice]', para: 1, shape: { cc: 0.7 } },
    { id: 'vasmp', fam: 'Assimilation', name: 'Progressive voicing assimilation', r: '[−son] → [αvoice] / [−son, αvoice] _', para: 1, shape: { cc: 0.7 } },
    { id: 'npa', fam: 'Assimilation', name: 'Nasal place assimilation', r: '[+nasal, +cons] → [αplace] / _ [+cons, αplace]', allo: 1, para: 1, shape: { cc: 0.7 } },
    { id: 'vnas', fam: 'Assimilation', name: 'Vowel nasalization', r: '[+syl] → [+nasal] / _ [+nasal, +cons]', allo: 1 },
    { id: 'flap', fam: 'Lenition', name: 'Flapping', r: '[+cor, +ant, −son, −cont, −del rel] → [+son, +cont, +voice] / V _ V', allo: 1, para: 1 },
    { id: 'spir', fam: 'Lenition', name: 'Intervocalic spirantization', r: '[−son, −cont, +voice, −del rel] → [+cont, −strid] / V _ V', allo: 1, para: 1 },
    { id: 'spir2', fam: 'Lenition', name: 'Postvocalic spirantization', r: '[−son, −cont, −voice, −del rel] → [+cont, −strid] / V _', allo: 1 },
    { id: 'debuc', fam: 'Lenition', name: 'Debuccalization before consonants', r: '[−son, +cont, −voice] → h / _ [+cons]', para: 1, shape: { cc: 0.6 } },
    { id: 'hdel', fam: 'Deletion', name: 'Intervocalic h-deletion', r: 'h → ∅ / V _ V', para: 1, need: ['h'] },
    { id: 'kpal', fam: 'Palatalization', name: 'Velar palatalization', r: '[+dorsal, +high, −son, −cont] → [+cor, −ant, +del rel] / _ [+syl, −back]', allo: 1, para: 1 },
    { id: 'spal', fam: 'Palatalization', name: 'Sibilant palatalization', r: '[+strid, +ant] → [−ant] / _ [+syl, +high, −back]', allo: 1, para: 1 },
    { id: 'tpal', fam: 'Palatalization', name: 'Coronal stop palatalization', r: '[+cor, +ant, −cont, −son, −del rel] → [−ant, +strid, +del rel] / _ [+syl, +high, −back]', allo: 1, para: 1 },
    { id: 'assib', fam: 'Palatalization', name: 'Assibilation', r: '[+cor, +ant, −cont, −son, −del rel] → [+del rel, +strid] / _ [+syl, +high]', allo: 1 },
    { id: 'vdev', fam: 'Vowels', name: 'High vowel devoicing', r: '[+syl, +high] → [−voice] / [−voice] _ [−voice]', allo: 1, shape: { cc: 0 } },
    { id: 'vdevf', fam: 'Vowels', name: 'Final vowel devoicing', r: '[+syl, +high] → [−voice] / [−voice] _ #', allo: 1 },
    { id: 'lax', fam: 'Vowels', name: 'Laxing in closed syllables', r: '[+syl, +tense] → [−tense] / _ C {#, C}', allo: 1, vset: [['i', 'e', 'a', 'o', 'u']] },
    { id: 'raise', fam: 'Vowels', name: 'Raising before nasals', r: '[+syl, −low] → [+high] / _ [+nasal]', allo: 1, para: 1, vset: [['i', 'e', 'a', 'o', 'u'], ['i', 'e', 'ɛ', 'a', 'ɔ', 'o', 'u']] },
    { id: 'lower', fam: 'Vowels', name: 'Lowering before uvulars', r: '[+syl, +high] → [−high] / _ [−syl, +dorsal, −high]', allo: 1, need: ['q', 'χ'], vset: [['i', 'a', 'u']] },
    { id: 'glide', fam: 'Vowels', name: 'Glide formation', r: '[+syl, +high] → [−syl] / _ [+syl]', para: 1, shape: { hia: 0.35 } },
    { id: 'umlaut', fam: 'Vowels', name: 'Umlaut (fronting before a high front vowel)', r: '[+syl, +back] → [−back] / _ C₀ [+syl, +high, −back]', allo: 1, para: 1, vset: [['i', 'e', 'a', 'o', 'u']] },
    { id: 'bharm', fam: 'Harmony', name: 'Backness harmony', r: '[+syl] → [αback] / [+syl, αback] C₀ _', para: 1, vset: [['i', 'e', 'ɯ', 'a'], ['i', 'e', 'y', 'ø', 'ɯ', 'a', 'u', 'o']] },
    { id: 'rharm', fam: 'Harmony', name: 'Rounding harmony (high vowels)', r: '[+syl, +high] → [αround] / [+syl, αround] C₀ _', para: 1, vset: [['i', 'y', 'ɯ', 'u', 'e', 'o', 'a']] },
    { id: 'hiat', fam: 'Deletion', name: 'Vowel deletion in hiatus', r: '[+syl] → ∅ / _ [+syl]', para: 1, shape: { hia: 0.35 } },
    { id: 'ccdel', fam: 'Deletion', name: 'Final cluster simplification', r: '[+cons] → ∅ / [+cons] _ #', para: 1, shape: { fcc: 0.45 } },
    { id: 'apoc', fam: 'Deletion', name: 'Final vowel deletion after a sonorant', r: '[+syl] → ∅ / [+son, +cons] _ #', para: 1 },
    { id: 'epen', fam: 'Insertion', name: 'Schwa epenthesis in final clusters', r: '∅ → ə / [+cons] _ [+cons] #', para: 1, shape: { fcc: 0.45 } },
    { id: 'epen2', fam: 'Insertion', name: 'Epenthesis between obstruents', r: '∅ → i / [−son] _ [−son]', para: 1, shape: { cc: 0.6 } },
    { id: 'proth', fam: 'Insertion', name: 'Prothesis before s + consonant', r: '∅ → e / # _ s C', para: 1, need: ['s'], shape: { icc: 0.5 } }
  ];
  LIB.forEach(function (x) { x.rule = P.parseRule(x.r); });
  var FAMS = LIB.map(function (x) { return x.fam; }).filter(function (f, i, a) { return a.indexOf(f) === i; });

  /* ================= random ================= */
  function rngOf(seed) {
    var a = seed >>> 0;
    return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function pick(rng, a) { return a[Math.floor(rng() * a.length)]; }
  function shuffle(rng, a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

  /* ================= inventories ================= */
  var CPOOL = [['p', 1], ['t', 1], ['k', 1], ['m', 1], ['n', 1], ['s', 0.95], ['l', 0.85], ['b', 0.7], ['d', 0.7], ['ɡ', 0.65],
    ['j', 0.75], ['w', 0.7], ['ɾ', 0.7], ['f', 0.55], ['h', 0.5], ['z', 0.4], ['ʃ', 0.45], ['tʃ', 0.45], ['v', 0.35],
    ['dʒ', 0.3], ['x', 0.2], ['ʔ', 0.2], ['ɲ', 0.15], ['ts', 0.12], ['ʒ', 0.12], ['ŋ', 0.2], ['θ', 0.08], ['q', 0.06]];
  var VSYS = [[['i', 'e', 'a', 'o', 'u'], 0.45], [['i', 'a', 'u'], 0.15], [['i', 'e', 'ɛ', 'a', 'ɔ', 'o', 'u'], 0.2],
    [['i', 'e', 'a', 'o', 'u', 'ə'], 0.1], [['i', 'ɪ', 'e', 'ɛ', 'a', 'ɔ', 'o', 'ʊ', 'u'], 0.1]];
  var COMMON = SEGS.filter(function (s) { return !/[̥̃ʰ]/.test(s.sym); });

  function elemsOf(r) {
    var out = [];
    function add(e) { if (!e) return; if (e.t === 'alt') e.o.forEach(add); else if (e.t === 'b' || e.t === 's') out.push(e); }
    r.L.forEach(add); r.R.forEach(add);
    return out;
  }
  function members(el, inv) { return inv.filter(function (s) { return P.matchSeg(s, el, {}); }); }
  function buildInv(rng, specs) {
    var inv = [];
    CPOOL.forEach(function (c) { if (rng() < c[1]) inv.push(BY[c[0]]); });
    var vs = null;
    specs.forEach(function (sp) { if (sp.vset) vs = pick(rng, sp.vset); });
    if (!vs) { var x = rng(), acc = 0; for (var i = 0; i < VSYS.length; i++) { acc += VSYS[i][1]; if (x < acc) { vs = VSYS[i][0]; break; } } if (!vs) vs = VSYS[0][0]; }
    vs.forEach(function (v) { inv.push(BY[v]); });
    specs.forEach(function (sp) {
      (sp.need || []).forEach(function (s) { if (inv.indexOf(BY[s]) < 0) inv.push(BY[s]); });
      var r = sp.rule;
      // the target class needs at least two members (one for a single sound), each env element at least one
      if (r.A && r.A.t === 'b') {
        var have = members(r.A, inv).filter(function (s) { return !P.isV(s) || vs.indexOf(s.sym) >= 0; });
        var cand = shuffle(rng, members(r.A, COMMON).filter(function (s) { return inv.indexOf(s) < 0 && !P.isV(s); }));
        while (have.length < 2 && cand.length) { var c = cand.pop(); inv.push(c); have.push(c); }
      } else if (r.A && r.A.t === 's' && inv.indexOf(r.A.s) < 0) inv.push(r.A.s);
      elemsOf(r).forEach(function (el) {
        if (members(el, inv).length) return;
        var cand2 = members(el, COMMON).filter(function (s) { return !P.isV(s); });
        if (!cand2.length) cand2 = members(el, COMMON);
        if (cand2.length) inv.push(pick(rng, cand2.slice(0, 6)));
      });
    });
    return inv;
  }

  /* ================= words ================= */
  function genWord(rng, inv, sh, nsylMax) {
    var Cs = inv.filter(function (s) { return !P.isV(s); }), Vs = inv.filter(P.isV);
    var Cod = Cs.filter(function (s) { return s.f.son === '+' && s.f.cons === '+' || s.sym === 's'; });
    var Obs = Cs.filter(function (s) { return s.f.son === '-' && s.f.cons === '+'; });
    var n = 1 + Math.floor(rng() * (nsylMax || 3));
    if (n === 1 && rng() < 0.5) n = 2;
    var w = [];
    for (var k = 0; k < n; k++) {
      var last = k === n - 1;
      var onset = k === 0 ? rng() < 0.85 : rng() > (sh.hia || 0.04);
      if (onset) {
        if (k === 0 && sh.icc && rng() < sh.icc && BY.s && inv.indexOf(BY.s) >= 0) w.push(BY.s);
        w.push(pick(rng, Cs));
      }
      w.push(pick(rng, Vs));
      if (last) {
        if (rng() < 0.4) {
          if (rng() < (sh.fcc || 0.05)) { w.push(pick(rng, Cod.length ? Cod : Cs)); w.push(pick(rng, Obs.length ? Obs : Cs)); }
          else w.push(pick(rng, Cs));
        }
      } else if (rng() < (sh.cc != null ? sh.cc : 0.25)) w.push(pick(rng, rng() < 0.6 && Cod.length && !sh.cc ? Cod : Cs));
    }
    // no glides or laryngeals next to vowels they would merge with, no triple consonants
    for (var i = 2; i < w.length; i++) if (!P.isV(w[i]) && !P.isV(w[i - 1]) && !P.isV(w[i - 2])) return null;
    for (var j = 1; j < w.length; j++) if (w[j] === w[j - 1]) return null;
    return w;
  }
  function shapeOf(specs) {
    var sh = {};
    specs.forEach(function (sp) { var s = sp.shape || {}; for (var k in s) sh[k] = Math.max(sh[k] || 0, s[k]); });
    if (specs.some(function (sp) { return sp.shape && sp.shape.cc === 0; })) sh.cc = 0.1;
    return sh;
  }

  /* trace: where a rule changed the word (for hints and the solver) */
  function events(rule, ur) {
    var sr = P.apply(rule, ur);
    if (!sr || sr === ur) return [];
    var ev = [];
    if (sr.length === ur.length) { for (var i = 0; i < ur.length; i++) if (ur[i] !== sr[i]) ev.push({ i: i, from: ur[i], to: sr[i] }); return ev; }
    // deletion / insertion: align by longest common prefix/suffix chunks
    var a = 0, b = 0;
    while (a < ur.length || b < sr.length) {
      if (a < ur.length && b < sr.length && ur[a] === sr[b]) { a++; b++; continue; }
      if (sr.length < ur.length) { ev.push({ i: a, from: ur[a], to: null }); a++; }
      else { ev.push({ i: a, from: null, to: sr[b] }); b++; }
      if (ev.length > 6) break;
    }
    return ev;
  }

  /* ================= solver: is the intended rule the unique simplest answer? ================= */
  function bcost(e) {
    if (!e) return 0;
    if (e.t === 's') return 2;
    if (e.t === '#') return 1;
    if (e.t === 'b') return e.cv ? 1 : e.b.length;
    if (e.t === 'star') return (e.cv ? 1 : e.b.length) + 1;
    if (e.t === 'alt') return e.o.reduce(function (s, x) { return s + bcost(x); }, 1);
    return 1;
  }
  function cost(r) { return (r.A ? bcost(r.A) : 0) + (r.B ? bcost(r.B) : 0) + r.L.reduce(function (s, e) { return s + bcost(e); }, 0) + r.R.reduce(function (s, e) { return s + bcost(e); }, 0); }
  var PRIO = ['syl', 'cons', 'son', 'cont', 'nas', 'voice', 'lab', 'cor', 'dors', 'high', 'low', 'back', 'rnd', 'ant', 'strid', 'delrel', 'lat', 'tense', 'distr', 'sg', 'cg'];
  function shared(segs) {
    var out = [];
    if (!segs.length) return out;
    PRIO.forEach(function (f) {
      var v = segs[0].f[f];
      if (v === '0') return;
      for (var i = 1; i < segs.length; i++) if (segs[i].f[f] !== v) return;
      out.push([f, v]);
    });
    return out;
  }
  function subsets(arr, maxK) {
    var out = [[]];
    (function rec(start, cur) {
      if (cur.length >= maxK) return;
      for (var i = start; i < arr.length; i++) { var n = cur.concat([arr[i]]); out.push(n); rec(i + 1, n); }
    })(0, []);
    return out;
  }
  var UNIV = [];
  function extKey(e) {
    if (!e) return '0';
    if (e.t === '#') return '#';
    var k = '';
    for (var i = 0; i < UNIV.length; i++) k += P.matchSeg(UNIV[i], e, {}) ? '1' : '0';
    return k;
  }
  function dedupe(list, keyOf) {
    var seen = {}, out = [];
    list.slice().sort(function (a, b) { return a.c - b.c; }).forEach(function (x) { var k = keyOf(x); if (!seen[k]) { seen[k] = 1; out.push(x); } });
    return out;
  }
  function sideCands(evs, urs, dir, maxB) {
    // candidate environment sequences on one side (dir -1 left, +1 right)
    var n1 = [], n2 = [], edge1 = true, any1 = false, edge2 = true;
    evs.forEach(function (e) {
      var w = urs[e.w], p1 = dir < 0 ? e.i - 1 : (e.from ? e.i + 1 : e.i), p2 = p1 + dir;
      if (p1 >= 0 && p1 < w.length) { n1.push(w[p1]); edge1 = false; any1 = true; } else n1.push(null);
      if (p2 >= 0 && p2 < w.length) { n2.push(w[p2]); edge2 = false; } else n2.push(null);
    });
    var out = [{ els: [], c: 0 }];
    if (n1.every(function (x) { return x === null; })) { out.push({ els: [{ t: '#' }], c: 1 }); return out; }
    if (!n1.every(Boolean)) return out;
    var s1 = shared(n1), b1 = subsets(s1, maxB).filter(function (x) { return x.length; });
    b1.forEach(function (b) {
      var e = { t: 'b', b: b };
      out.push({ els: [e], c: b.length });
      if (n2.every(function (x) { return x === null; })) out.push({ els: dir < 0 ? [{ t: '#' }, e] : [e, { t: '#' }], c: b.length + 1 });
      else if (n2.every(Boolean)) subsets(shared(n2), 1).filter(function (x) { return x.length; }).forEach(function (b2) {
        var e2 = { t: 'b', b: b2 };
        out.push({ els: dir < 0 ? [e2, e] : [e, e2], c: b.length + 1 });
      });
    });
    return dedupe(out, function (x) { return x.els.map(extKey).join('|'); });
  }
  function solve(intended, urs, srs, testPool, budgetMs) {
    var t0 = Date.now(), ic = cost(intended);
    var uni = [];
    function addU(w) { if (w) w.forEach(function (x) { if (uni.indexOf(x) < 0) uni.push(x); }); }
    urs.forEach(addU); srs.forEach(addU); testPool.forEach(function (w) { addU(w); addU(P.apply(intended, w)); });
    UNIV = uni;
    var evs = [];
    urs.forEach(function (u, wi) { events(intended, u).forEach(function (e) { e.w = wi; evs.push(e); }); });
    if (!evs.length) return { competitors: [], checked: 0, cost: ic };
    var isDel = evs.every(function (e) { return e.to === null; }), isIns = evs.every(function (e) { return e.from === null; });
    if (!isDel && !isIns && evs.some(function (e) { return !e.from || !e.to; })) return { competitors: [], checked: 0, cost: ic, skipped: true };
    var As = [], Bs = [];
    if (isIns) { As = [{ e: null, c: 0 }]; var t = evs[0].to; Bs = [{ e: { t: 's', s: t }, c: 2 }]; }
    else {
      var froms = evs.map(function (e) { return e.from; });
      var uniqF = froms.filter(function (s, i, a) { return a.indexOf(s) === i; });
      if (uniqF.length === 1) As.push({ e: { t: 's', s: uniqF[0] }, c: 2 });
      subsets(shared(froms), 3).forEach(function (b) { if (b.length) As.push({ e: { t: 'b', b: b }, c: b.length }); });
      if (isDel) Bs = [{ e: null, c: 0 }];
      else {
        var tos = evs.map(function (e) { return e.to; }), uniqT = tos.filter(function (s, i, a) { return a.indexOf(s) === i; });
        if (uniqT.length === 1) Bs.push({ e: { t: 's', s: uniqT[0] }, c: 2 });
        var diffF = [];
        P.FEATS.forEach(function (f) { if (evs.every(function (e) { return e.to.f[f] !== '0'; }) && evs.some(function (e) { return e.from.f[f] !== e.to.f[f]; })) diffF.push(f); });
        var sharedT = shared(tos).filter(function (fv) { return diffF.indexOf(fv[0]) >= 0; });
        subsets(sharedT, 3).forEach(function (b) {
          if (!b.length) return;
          var ok = evs.every(function (e) { var sp = {}; b.forEach(function (fv) { sp[fv[0]] = fv[1]; }); return P.changeSeg(e.from, sp) === e.to; });
          if (ok) Bs.push({ e: { t: 'b', b: b }, c: b.length });
        });
        diffF.forEach(function (f) { Bs.push({ e: { t: 'b', b: [[f, { v: 'α', neg: false }]] }, c: 1, alpha: f }); });
      }
    }
    As = dedupe(As, function (x) { return extKey(x.e); });
    var Ls = sideCands(evs, urs, -1, 2), Rs = sideCands(evs, urs, 1, 2);
    // order to check words: changed words first (most hypotheses fail there fast)
    var order = urs.map(function (_, i) { return i; }).sort(function (a, b) { return (srs[b] === urs[b] ? 0 : 1) - (srs[a] === urs[a] ? 0 : 1); });
    var consistent = [], checked = 0;
    function test(r) {
      checked++;
      for (var k = 0; k < order.length; k++) {
        var i = order[k], o = P.apply(r, urs[i]);
        if (!o || !P.same(o, srs[i])) return false;
      }
      return true;
    }
    outer:
    for (var a = 0; a < As.length; a++) for (var b = 0; b < Bs.length; b++) {
      var cab = As[a].c + Bs[b].c;
      if (cab > ic) continue;
      for (var l = 0; l < Ls.length; l++) for (var rr = 0; rr < Rs.length; rr++) {
        var L = Ls[l].els, R = Rs[rr].els, c = cab + Ls[l].c + Rs[rr].c;
        if (Bs[b].alpha) {
          // the α must appear in the first environment element on one side
          var f = Bs[b].alpha, side = L.length ? 'L' : R.length ? 'R' : null;
          if (!side || (L.length && R.length)) continue;
          var els = (side === 'L' ? L : R).slice(), idx = side === 'L' ? els.length - 1 : 0;
          if (els[idx].t !== 'b' || els[idx].b.some(function (fv) { return fv[0] === f; })) continue;
          els[idx] = { t: 'b', b: els[idx].b.concat([[f, { v: 'α', neg: false }]]) };
          if (side === 'L') L = els; else R = els;
          c += 1;
        }
        if (c > ic) continue;
        var r = { A: As[a].e, B: Bs[b].e, L: L, R: R, iter: false };
        if (test(r)) { r.text = P.ruleText(r); r.cost = c; consistent.push(r); }
        if (checked > budgetMs) break outer;
      }
    }
    // a competitor is a consistent rule, no costlier than the intended one, that predicts something different elsewhere
    var competitors = [], equivalents = [];
    consistent.forEach(function (r) {
      for (var i = 0; i < testPool.length; i++) {
        var u = testPool[i], x = P.apply(intended, u), y = P.apply(r, u);
        if (!x || !y) continue;
        if (!P.same(x, y)) { competitors.push({ rule: r, witness: u }); return; }
      }
      equivalents.push(r);
    });
    return { competitors: competitors, equivalents: equivalents, checked: checked, cost: ic, ms: Date.now() - t0, timedOut: checked > budgetMs };
  }

  /* ================= glosses ================= */
  var NOUNS = ('house dog fish tree stone river hand eye mouth water fire night sun moon star bird snake leaf root bone ' +
    'blood egg horn tail feather seed sand cloud rain wind smoke ash path mountain lake salt rope knife spear basket ' +
    'pot house boat bridge village field forest shadow song dream friend child mother father sister brother elder ' +
    'king guest thief hunter frog spider wolf bear goat horse cow pig mouse ant bee fly worm owl crow deer fox rabbit ' +
    'nose ear tooth tongue knee foot neck back skin hair heart belly arm head door roof wall bowl spoon cup bread ' +
    'meat milk honey rice bean fruit flower grass thorn island shore wave stick drum flute hat shoe cloth needle ' +
    'mat bed fence well cave hole hill ice snow mist storm dust mud clay gold iron coin gift word name story game').split(' ')
    .filter(function (w, i, a) { return a.indexOf(w) === i; });
  var VERBS = ('see eat drink sleep run walk sing dance swim fly fall sit stand give take hold throw cut burn wash ' +
    'cook carry hear speak laugh cry dig climb pull push hide find buy sell build open close lie fight hunt fish grow ' +
    'teach learn write read count wait call play rest smell kill die live sew weave break tie bite kick blow').split(' ');

  /* ================= problem builders ================= */
  var TYPES = { allo: 'Allophones (complementary distribution)', ursr: 'Underlying → surface forms', para: 'Alternations in a paradigm', two: 'Two rules and their ordering' };

  function libFor(type, fam) {
    return LIB.filter(function (x) {
      if (fam && fam !== 'any' && x.fam !== fam) return false;
      if (type === 'allo') return !!x.allo;
      if (type === 'para') return !!x.para;
      return true;
    });
  }
  function uniqKey(w) { return P.str(w); }
  function pool(rng, inv, sh, n, rules, maxSyl) {
    var seen = {}, out = [];
    for (var t = 0; t < n * 6 && out.length < n; t++) {
      var w = genWord(rng, inv, sh, maxSyl);
      if (!w) continue;
      var k = uniqKey(w);
      if (seen[k]) continue;
      seen[k] = 1;
      var sr = P.applyAll(rules, w);
      if (!sr) continue;
      out.push(w);
    }
    return out;
  }
  function changedOutputs(rule, words) {
    var outs = [];
    words.forEach(function (w) { events(rule, w).forEach(function (e) { if (e.to && outs.indexOf(e.to) < 0) outs.push(e.to); }); });
    return outs;
  }
  function targetPresent(rule, w) {
    if (!rule.A) return false;
    return w.some(function (s) { return !!P.matchSeg(s, rule.A, {}); });
  }

  function single(type, opts, rng) {
    var diff = opts.diff || 2;
    for (var attempt = 0; attempt < 40; attempt++) {
      var cands = libFor(type, opts.fam);
      if (opts.ruleId) cands = LIB.filter(function (x) { return x.id === opts.ruleId; });
      if (!cands.length) return { error: 'No rules in that family work for this kind of problem. Pick another family.' };
      var spec = pick(rng, cands), rule = spec.rule, sh = shapeOf([spec]);
      var inv = buildInv(rng, [spec]);
      var words = pool(rng, inv, sh, 900, [rule]);
      if (type === 'allo') {
        // the changed sounds must not be phonemes of the language
        var outs = changedOutputs(rule, words), clash = outs.filter(function (s) { return inv.indexOf(s) >= 0; });
        if (clash.length) {
          inv = inv.filter(function (s) { return clash.indexOf(s) < 0; });
          words = pool(rng, inv, sh, 900, [rule]);
          if (changedOutputs(rule, words).some(function (s) { return inv.indexOf(s) >= 0; })) continue;
        }
        // and the targets must still occur unchanged somewhere
      }
      var hits = [], tgt = [], fill = [];
      words.forEach(function (w) {
        var sr = P.apply(rule, w);
        if (sr !== w && !P.same(sr, w)) hits.push(w);
        else if (targetPresent(rule, w)) tgt.push(w);
        else fill.push(w);
      });
      if (hits.length < 6 || (rule.A && tgt.length < 4)) continue;
      var total = type === 'allo' ? [12, 16, 20][diff - 1] : [10, 14, 18][diff - 1];
      var nh = Math.round(total * [0.5, 0.42, 0.36][diff - 1]), nt = Math.round(total * 0.33), nf = total - nh - nt;
      var data = shuffle(rng, hits).slice(0, nh).concat(shuffle(rng, tgt).slice(0, nt)).concat(shuffle(rng, fill).slice(0, nf));
      var testPool = words.slice(0, 600);
      var rep = null, added = 0;
      for (var it = 0; it < 6; it++) {
        rep = solve(rule, data, data.map(function (u) { return P.apply(rule, u); }), testPool, 40000);
        if (!rep.competitors.length) break;
        var wit = rep.competitors[0].witness;
        if (data.indexOf(wit) >= 0) break;
        data.push(wit); added++;
      }
      if (rep && rep.competitors.length) continue;
      data = shuffle(rng, data);
      var glosses = shuffle(rng, NOUNS.concat(VERBS));
      var items = data.map(function (u, i) { return { ur: u, sr: P.apply(rule, u), gloss: glosses[i] }; });
      var outs2 = changedOutputs(rule, data), focus = [];
      data.forEach(function (u) { events(rule, u).forEach(function (e) { if (e.from && focus.indexOf(e.from) < 0) focus.push(e.from); }); });
      return {
        type: type, rules: [spec], items: items, inv: inv, focus: focus, outputs: outs2,
        solver: { checked: rep ? rep.checked : 0, added: added, equivalents: rep ? eqList(rep.equivalents) : [], cost: rep ? rep.cost : 0, ms: rep ? rep.ms : 0, skipped: rep && rep.skipped }
      };
    }
    return { error: 'Could not build a clean problem with these settings. Try again or pick another family.' };
  }

  function eqList(list) {
    return list.slice().sort(function (a, b) { return a.cost - b.cost || a.text.length - b.text.length; }).map(function (r) { return r.text; });
  }
  function randAffix(rng, inv, pre) {
    var Cs = inv.filter(function (s) { return !P.isV(s) && s.f.cons === '+'; }), Vs = inv.filter(P.isV);
    var shapes = pre ? ['CV', 'V', 'C', 'VC'] : ['V', 'VC', 'CV', 'C', 'Vn'];
    var sh = pick(rng, shapes), out = [];
    for (var i = 0; i < sh.length; i++) {
      var ch = sh[i];
      if (ch === 'C') out.push(pick(rng, Cs));
      else if (ch === 'V') out.push(pick(rng, Vs));
      else if (ch === 'n') out.push(pick(rng, Cs.filter(function (s) { return s.f.son === '+'; }).concat(Cs).slice(0, 4)));
    }
    return out;
  }
  var SUFFIX_LABELS = ['plural', 'my ___', 'in the ___', 'small ___', 'the ___', 'to the ___', 'two ___s', 'with a ___'];
  var PREFIX_LABELS = ['your ___', 'not a ___', 'many ___s', 'his ___', 'like a ___'];

  function paradigm(opts, rng) {
    var diff = opts.diff || 2;
    for (var attempt = 0; attempt < 30; attempt++) {
      var cands = libFor('para', opts.fam);
      if (opts.ruleId) cands = LIB.filter(function (x) { return x.id === opts.ruleId; });
      if (!cands.length) return { error: 'No rules in that family work as a paradigm. Pick another family.' };
      var spec = pick(rng, cands), rule = spec.rule, sh = shapeOf([spec]);
      var inv = buildInv(rng, [spec]);
      var stems = pool(rng, inv, sh, 500, [rule], 2);
      var best = null;
      for (var t = 0; t < 40; t++) {
        var a1 = randAffix(rng, inv, false), pre2 = rng() < 0.3, a2 = randAffix(rng, inv, pre2);
        if (P.same(a1, a2) && !pre2) continue;
        var rows = [], nAlt = 0, hitA = 0, hitB = 0;
        for (var s = 0; s < stems.length; s++) {
          var st = stems[s];
          var urs = [st, st.concat(a1), pre2 ? a2.concat(st) : st.concat(a2)];
          var srs = urs.map(function (u) { return P.apply(rule, u); });
          if (srs.some(function (x) { return !x; })) continue;
          var ch = srs.map(function (x, i) { return !P.same(x, urs[i]); });
          var kind = ch.every(Boolean) ? 'always' : ch.some(Boolean) ? 'alt' : 'never';
          if (kind === 'alt') { nAlt++; if (ch[1] !== ch[0]) hitA++; if (ch[2] !== ch[0]) hitB++; }
          rows.push({ stem: st, urs: urs, srs: srs, kind: kind });
        }
        var score = Math.min(nAlt, 10) + (hitA ? 2 : 0) + (hitB ? 2 : 0);
        if (!best || score > best.score) best = { score: score, a1: a1, a2: a2, pre2: pre2, rows: rows };
        if (score >= 14) break;
      }
      if (!best) continue;
      var alt = best.rows.filter(function (r) { return r.kind === 'alt'; }), nev = best.rows.filter(function (r) { return r.kind === 'never'; });
      if (alt.length < 4 || nev.length < 2) continue;
      var nAltRows = [4, 5, 6][diff - 1], nNev = [2, 3, 4][diff - 1];
      // controls: prefer non-alternating stems that contain a sound the rule produces (to show the contrast)
      var outs = changedOutputs(rule, alt.map(function (r) { return r.urs[0]; }).concat(alt.map(function (r) { return r.urs[1]; })));
      // offsets (from the stem's end) where alternating stems change; good controls have a produced sound right there
      var offs = {};
      alt.forEach(function (r) { r.urs.forEach(function (u, j) {
        var start = j === 2 && best.pre2 ? best.a2.length : 0;
        events(rule, u).forEach(function (e) { var k = e.i - start; if (k >= 0 && k < r.stem.length) offs[r.stem.length - 1 - k] = 1; });
      }); });
      var nevGood = nev.filter(function (r) { return Object.keys(offs).some(function (o) { var s = r.stem[r.stem.length - 1 - o]; return s && outs.indexOf(s) >= 0; }); });
      if (!nevGood.length) nevGood = nev.filter(function (r) { return r.stem.some(function (s) { return outs.indexOf(s) >= 0; }); });
      var chosen = shuffle(rng, alt).slice(0, nAltRows).concat(shuffle(rng, nevGood).slice(0, nNev)).concat(shuffle(rng, nev).slice(0, Math.max(0, nNev - nevGood.length)));
      chosen = chosen.filter(function (r, i, a) { return a.indexOf(r) === i; });
      // solver over every cell
      var testPool = [];
      best.rows.slice(0, 200).forEach(function (r) { testPool.push.apply(testPool, r.urs); });
      var rep, added = 0;
      for (var it = 0; it < 6; it++) {
        var urs2 = [], srs2 = [];
        chosen.forEach(function (r) { r.urs.forEach(function (u, i) { urs2.push(u); srs2.push(r.srs[i]); }); });
        rep = solve(rule, urs2, srs2, testPool, 40000);
        if (!rep.competitors.length) break;
        var wit = rep.competitors[0].witness, row = null;
        best.rows.forEach(function (r) { if (!row && r.urs.indexOf(wit) >= 0) row = r; });
        if (!row || chosen.indexOf(row) >= 0) break;
        chosen.push(row); added++;
      }
      if (rep.competitors.length) continue;
      chosen = shuffle(rng, chosen);
      var gl = shuffle(rng, NOUNS);
      var lab1 = pick(rng, SUFFIX_LABELS), lab2 = best.pre2 ? pick(rng, PREFIX_LABELS) : pick(rng, SUFFIX_LABELS.filter(function (x) { return x !== lab1; }));
      var focus = [];
      chosen.forEach(function (r) { r.urs.forEach(function (u) { events(rule, u).forEach(function (e) { if (e.from && focus.indexOf(e.from) < 0) focus.push(e.from); }); }); });
      return {
        type: 'para', rules: [spec], inv: inv, focus: focus, outputs: outs,
        cols: ['___', lab1, lab2], affixes: [best.a1, best.a2], prefix2: best.pre2,
        rows: chosen.map(function (r, i) { return { gloss: gl[i], stem: r.stem, cells: r.urs.map(function (u, j) { return { ur: u, sr: r.srs[j] }; }) }; }),
        solver: { checked: rep.checked, added: added, equivalents: eqList(rep.equivalents), cost: rep.cost, ms: rep.ms, skipped: rep.skipped }
      };
    }
    return { error: 'Could not build a clean paradigm with these settings. Try again or pick another family.' };
  }

  function countEv(rule, w) { return events(rule, w).length; }
  function interaction(first, second, ws) {
    // how does the first rule affect the second (feeding/bleeding), or how would the second have affected the first?
    var feed = 0, bleed = 0, cfeed = 0, cbleed = 0;
    ws.forEach(function (w) {
      var a = P.apply(first, w);
      if (!a) return;
      var n0 = countEv(second, w), n1 = countEv(second, a);
      if (n1 > n0) feed++; else if (n1 < n0) bleed++;
      var b = P.apply(second, w);
      if (!b) return;
      var m0 = countEv(first, w), m1 = countEv(first, b);
      if (m1 > m0) cfeed++; else if (m1 < m0) cbleed++;
    });
    var best = [['feeding', feed], ['bleeding', bleed], ['counterfeeding', cfeed], ['counterbleeding', cbleed]].sort(function (x, y) { return y[1] - x[1]; })[0];
    return best[1] ? best[0] : 'none';
  }
  function twoRules(opts, rng) {
    var diff = opts.diff || 2;
    for (var attempt = 0; attempt < 120; attempt++) {
      var c1 = libFor('two', opts.fam), c2 = LIB;
      var s1 = pick(rng, c1), s2 = pick(rng, c2);
      if (s1 === s2 || s1.fam === s2.fam && rng() < 0.5) continue;
      var order = rng() < 0.5 ? [s1, s2] : [s2, s1];
      var r1 = order[0].rule, r2 = order[1].rule, sh = shapeOf(order);
      var inv = buildInv(rng, order);
      var words = pool(rng, inv, sh, 1200, [r1, r2]);
      var sens = [], h1 = [], h2 = [], fill = [];
      words.forEach(function (w) {
        var ab = P.applyAll([r1, r2], w), ba = P.applyAll([r2, r1], w);
        if (!ab || !ba) return;
        var x1 = countEv(r1, w) > 0, x2 = countEv(r2, w) > 0;
        if (!P.same(ab, ba)) sens.push(w);
        else if (x1 && !x2) h1.push(w);
        else if (x2 && !x1) h2.push(w);
        else if (!x1 && !x2) fill.push(w);
      });
      if (sens.length < 3 || h1.length < 3 || h2.length < 3) continue;
      var kind = interaction(r1, r2, sens);
      if (kind === 'none') continue;
      var ns = [3, 4, 5][diff - 1], n1 = [3, 3, 4][diff - 1], n2 = [3, 3, 4][diff - 1], nf = [1, 2, 3][diff - 1];
      var data = shuffle(rng, sens).slice(0, ns).concat(shuffle(rng, h1).slice(0, n1), shuffle(rng, h2).slice(0, n2), shuffle(rng, fill).slice(0, nf));
      data = shuffle(rng, data);
      var gl = shuffle(rng, NOUNS.concat(VERBS));
      return {
        type: 'two', rules: order, inv: inv, interaction: kind,
        items: data.map(function (u, i) { return { ur: u, sr: P.applyAll([r1, r2], u), mid: P.apply(r1, u), gloss: gl[i], sensitive: sens.indexOf(u) >= 0 }; }),
        focus: [], outputs: []
      };
    }
    return { error: 'Could not find two interacting rules with these settings. Try again or pick “any” family.' };
  }

  function generate(opts) {
    var seed = opts.seed != null ? opts.seed : Math.floor(Math.random() * 1e9);
    var rng = rngOf(seed);
    var p = opts.type === 'para' ? paradigm(opts, rng) : opts.type === 'two' ? twoRules(opts, rng) : single(opts.type, opts, rng);
    p.seed = seed; p.opts = opts;
    return p;
  }

  /* ================= checking a student's answer ================= */
  function allForms(p) {
    if (p.type === 'para') { var o = []; p.rows.forEach(function (r) { r.cells.forEach(function (c, j) { o.push({ ur: c.ur, sr: c.sr, gloss: p.cols[j].replace('___', r.gloss) }); }); }); return o; }
    return p.items;
  }
  function check(p, text) {
    var rules;
    try { rules = P.parseRules(text); } catch (e) { return { ok: false, parseError: e.message }; }
    if (!rules.length) return { ok: false, parseError: 'Type a rule first, e.g. [−son] → [−voice] / _ #' };
    var forms = allForms(p);
    function run(urOf) {
      var bad = [];
      forms.forEach(function (f) {
        var got = P.applyAll(rules, urOf(f.ur));
        if (!got || !P.same(got, f.sr)) bad.push({ gloss: f.gloss, ur: urOf(f.ur), want: f.sr, got: got });
      });
      return bad;
    }
    var bad = run(function (u) { return u; }), basis = 'given';
    if (bad.length && p.type === 'allo') {
      // the student may have picked the other sound as basic: try underlying forms with that choice
      var map = {};
      forms.forEach(function (f) { events(p.rules[0].rule, f.ur).forEach(function (e) { if (e.from && e.to) map[e.from.sym] = e.to; }); });
      var bad2 = run(function (u) { return u.map(function (s) { return map[s.sym] || s; }); });
      if (bad2.length < bad.length) { bad = bad2; basis = 'swapped'; }
    }
    var res = { ok: !bad.length, wrong: bad.length, total: forms.length, bad: bad.slice(0, 4), basis: basis, rules: rules.map(function (r) { return r.text; }) };
    if (res.ok) {
      var mine = rules.reduce(function (s, r) { return s + cost(r); }, 0), ref = p.rules.reduce(function (s, x) { return s + cost(x.rule); }, 0);
      res.simpler = mine < ref; res.longer = mine > ref + 2;
      if (p.type === 'two' && rules.length < 2) res.note = 'One rule covered everything here, nice.';
    }
    return res;
  }

  function derivation(p, ur) {
    var steps = [], w = ur;
    p.rules.forEach(function (x) { var n = P.apply(x.rule, w); steps.push({ name: x.name, form: n, changed: n && !P.same(n, w) }); w = n; });
    return steps;
  }

  root.PG = {
    core: P, LIB: LIB, FAMS: FAMS, TYPES: TYPES, generate: generate, check: check, solve: solve, cost: cost,
    events: events, derivation: derivation, allForms: allForms, str: P.str
  };
  if (typeof module !== 'undefined') module.exports = root.PG;
})(typeof window !== 'undefined' ? window : globalThis);
