/* Phonology problem generator: engine (features, rules, generator, solver, checker).
   Runs in the browser (window.PG) and in Node (module.exports). No dependencies. */
(function (root) {
  'use strict';

  /* ================= features and segments ================= */
  var FEATS = ['syl', 'cons', 'son', 'cont', 'delrel', 'nas', 'lat', 'voice', 'sg', 'cg', 'lab', 'rnd',
    'cor', 'ant', 'distr', 'strid', 'dors', 'high', 'low', 'back', 'tense'];
  var FSHOW = { syl: 'syllabic', cons: 'consonantal', son: 'sonorant', cont: 'continuant', delrel: 'del rel',
    nas: 'nasal', lat: 'lateral', voice: 'voice', sg: 'spread gl', cg: 'constr gl', lab: 'labial', rnd: 'round',
    cor: 'coronal', ant: 'anterior', distr: 'distributed', strid: 'strident', dors: 'dorsal', high: 'high',
    low: 'low', back: 'back', tense: 'tense', place: 'place' };
  var PLACE = ['lab', 'cor', 'ant', 'distr', 'dors', 'high', 'low', 'back'];
  var ALIAS = {};
  [['syl', 'syllabic', 'syll'], ['cons', 'consonantal', 'cns'], ['son', 'sonorant', 'sonor'],
    ['cont', 'continuant', 'contin'], ['delrel', 'del rel', 'delayed release', 'dr', 'del. rel.', 'delayedrelease'],
    ['nas', 'nasal'], ['lat', 'lateral'], ['voice', 'voiced', 'vce', 'vc', 'vd'], ['sg', 'spread glottis', 'spread gl', 'spread', 's.g.'],
    ['cg', 'constricted glottis', 'constr gl', 'constricted', 'c.g.'], ['lab', 'labial'], ['rnd', 'round', 'rounded', 'rd'],
    ['cor', 'coronal'], ['ant', 'anterior', 'anter'], ['distr', 'distributed', 'dist'], ['strid', 'strident', 'str'],
    ['dors', 'dorsal', 'dor'], ['high', 'hi'], ['low', 'lo'], ['back', 'bk'], ['tense', 'tns', 'atr'], ['place', 'pl', 'poa']
  ].forEach(function (a) { a.forEach(function (n) { ALIAS[n] = a[0]; }); });

  var SEGS = [], BY = {};
  function mk(sym, f) { var s = { sym: sym, f: f, i: SEGS.length }; SEGS.push(s); BY[sym] = s; return s; }
  function blank(v) { var o = {}; FEATS.forEach(function (k) { o[k] = v; }); return o; }
  function assign(o, p) { for (var k in p) o[k] = p[k]; return o; }
  var PL = {
    bilab: { lab: '+', rnd: '-', cor: '-', ant: '0', distr: '0', dors: '-', high: '0', low: '0', back: '0' },
    labdent: { lab: '+', rnd: '-', cor: '-', ant: '0', distr: '0', dors: '-', high: '0', low: '0', back: '0' },
    dent: { lab: '-', rnd: '0', cor: '+', ant: '+', distr: '+', dors: '-', high: '0', low: '0', back: '0' },
    alv: { lab: '-', rnd: '0', cor: '+', ant: '+', distr: '-', dors: '-', high: '0', low: '0', back: '0' },
    palv: { lab: '-', rnd: '0', cor: '+', ant: '-', distr: '+', dors: '-', high: '0', low: '0', back: '0' },
    pal: { lab: '-', rnd: '0', cor: '-', ant: '0', distr: '0', dors: '+', high: '+', low: '-', back: '-' },
    vel: { lab: '-', rnd: '0', cor: '-', ant: '0', distr: '0', dors: '+', high: '+', low: '-', back: '+' },
    uvu: { lab: '-', rnd: '0', cor: '-', ant: '0', distr: '0', dors: '+', high: '-', low: '-', back: '+' },
    glot: { lab: '-', rnd: '0', cor: '-', ant: '0', distr: '0', dors: '-', high: '0', low: '0', back: '0' }
  };
  var MAN = {
    stop: { syl: '-', cons: '+', son: '-', cont: '-', delrel: '-', nas: '-', lat: '-', strid: '-' },
    affr: { syl: '-', cons: '+', son: '-', cont: '-', delrel: '+', nas: '-', lat: '-', strid: '+' },
    fric: { syl: '-', cons: '+', son: '-', cont: '+', delrel: '-', nas: '-', lat: '-', strid: '-' },
    nasal: { syl: '-', cons: '+', son: '+', cont: '-', delrel: '-', nas: '+', lat: '-', strid: '-' },
    lat: { syl: '-', cons: '+', son: '+', cont: '+', delrel: '-', nas: '-', lat: '+', strid: '-' },
    tap: { syl: '-', cons: '+', son: '+', cont: '+', delrel: '-', nas: '-', lat: '-', strid: '-' },
    glide: { syl: '-', cons: '-', son: '+', cont: '+', delrel: '-', nas: '-', lat: '-', strid: '-' },
    lar: { syl: '-', cons: '-', son: '-', delrel: '-', nas: '-', lat: '-', strid: '-' }
  };
  function C(sym, place, man, voice, extra) {
    var f = blank('-'); assign(f, MAN[man]); assign(f, PL[place]); f.voice = voice; f.tense = '0';
    if (extra) assign(f, extra);
    return mk(sym, f);
  }
  function V(sym, hi, lo, bk, rd, tn) {
    var f = blank('-');
    assign(f, { syl: '+', cons: '-', son: '+', cont: '+', voice: '+', lab: rd, rnd: rd, cor: '-', ant: '0', distr: '0',
      dors: '+', high: hi, low: lo, back: bk, tense: tn });
    return mk(sym, f);
  }
  // order matters only for ties: common sounds first
  C('p', 'bilab', 'stop', '-'); C('t', 'alv', 'stop', '-'); C('k', 'vel', 'stop', '-');
  C('b', 'bilab', 'stop', '+'); C('d', 'alv', 'stop', '+'); C('ɡ', 'vel', 'stop', '+');
  C('m', 'bilab', 'nasal', '+'); C('n', 'alv', 'nasal', '+'); C('ŋ', 'vel', 'nasal', '+'); C('ɲ', 'pal', 'nasal', '+');
  C('s', 'alv', 'fric', '-', { strid: '+' }); C('z', 'alv', 'fric', '+', { strid: '+' });
  C('ʃ', 'palv', 'fric', '-', { strid: '+' }); C('ʒ', 'palv', 'fric', '+', { strid: '+' });
  C('f', 'labdent', 'fric', '-', { strid: '+' }); C('v', 'labdent', 'fric', '+', { strid: '+' });
  C('tʃ', 'palv', 'affr', '-'); C('dʒ', 'palv', 'affr', '+'); C('ts', 'alv', 'affr', '-'); C('dz', 'alv', 'affr', '+');
  C('θ', 'dent', 'fric', '-'); C('ð', 'dent', 'fric', '+');
  C('ɸ', 'bilab', 'fric', '-'); C('β', 'bilab', 'fric', '+');
  C('x', 'vel', 'fric', '-'); C('ɣ', 'vel', 'fric', '+');
  C('ç', 'pal', 'fric', '-'); C('ʝ', 'pal', 'fric', '+');
  C('χ', 'uvu', 'fric', '-'); C('ʁ', 'uvu', 'fric', '+');
  C('c', 'pal', 'stop', '-'); C('ɟ', 'pal', 'stop', '+'); C('q', 'uvu', 'stop', '-'); C('ɢ', 'uvu', 'stop', '+');
  C('l', 'alv', 'lat', '+'); C('ɾ', 'alv', 'tap', '+');
  C('j', 'pal', 'glide', '+'); C('w', 'vel', 'glide', '+', { lab: '+', rnd: '+' });
  C('h', 'glot', 'lar', '-', { cont: '+', sg: '+' }); C('ʔ', 'glot', 'lar', '-', { cont: '-', cg: '+' });
  C('ɦ', 'glot', 'lar', '+', { cont: '+', sg: '+' });
  ['p', 't', 'k', 'c', 'q', 'tʃ', 'ts'].forEach(function (s) { var f = assign({}, BY[s].f); f.sg = '+'; mk(s + 'ʰ', f); });
  var VOW = [
    ['i', '+', '-', '-', '-', '+'], ['e', '-', '-', '-', '-', '+'], ['a', '-', '+', '+', '-', '-'], ['o', '-', '-', '+', '+', '+'],
    ['u', '+', '-', '+', '+', '+'], ['ɛ', '-', '-', '-', '-', '-'], ['ɔ', '-', '-', '+', '+', '-'], ['ɪ', '+', '-', '-', '-', '-'],
    ['ʊ', '+', '-', '+', '+', '-'], ['ə', '-', '-', '+', '-', '-'], ['y', '+', '-', '-', '+', '+'], ['ø', '-', '-', '-', '+', '+'],
    ['ɯ', '+', '-', '+', '-', '+'], ['ɤ', '-', '-', '+', '-', '+'], ['æ', '-', '+', '-', '-', '-'], ['ʏ', '+', '-', '-', '+', '-'],
    ['œ', '-', '-', '-', '+', '-']
  ];
  VOW.forEach(function (v) { V.apply(null, v); });
  VOW.forEach(function (v) { var f = assign({}, BY[v[0]].f); f.nas = '+'; mk(v[0] + '̃', f); });
  VOW.forEach(function (v) { var f = assign({}, BY[v[0]].f); f.voice = '-'; mk(v[0] + '̥', f); });
  var SYMS = SEGS.map(function (s) { return s.sym; }).sort(function (a, b) { return b.length - a.length; });
  var SYMALIAS = { 'g': 'ɡ', 't͡ʃ': 'tʃ', 'd͡ʒ': 'dʒ', 't͡s': 'ts', 'd͡z': 'dz', 'ʧ': 'tʃ', 'ʤ': 'dʒ', 'ʦ': 'ts', 'ʣ': 'dz',
    'r': 'ɾ', 'ɹ': 'ɾ', 'ɑ': 'a' };

  function isV(s) { return s.f.syl === '+'; }

  /* ================= bundles ================= */
  // a bundle is an array of [feat, val] where val is '+', '-', or a variable {v:'α', neg:bool}
  function matchSeg(seg, el, bind) {
    if (el.t === 's') return seg === el.s ? bind : null;
    if (el.t !== 'b') return null;
    var b = bind;
    for (var i = 0; i < el.b.length; i++) {
      var fv = el.b[i], f = fv[0], v = fv[1];
      if (typeof v === 'string') {
        if (f === 'place') return null;
        if (seg.f[f] !== v) return null;
      } else {
        var val;
        if (f === 'place') val = PLACE.map(function (p) { return seg.f[p]; }).join('');
        else { val = seg.f[f]; if (val === '0') return null; if (v.neg) val = val === '+' ? '-' : '+'; }
        if (b && b[v.v] !== undefined) { if (b[v.v] !== val) return null; }
        else { var nb = {}; for (var k in b) nb[k] = b[k]; nb[v.v] = val; b = nb; }
      }
    }
    return b || {};
  }

  var chCache = {};
  var MAXDIST = 5;
  // manner/major-class features never change unless the rule names them
  var PROTECT = { syl: 1, cons: 1, son: 1, cont: 1, nas: 1, lat: 1 };
  // change a segment to the closest existing segment that has all features in the (resolved) target spec
  function changeSeg(seg, spec) {
    var key = seg.sym + '|' + JSON.stringify(spec);
    if (key in chCache) return chCache[key];
    var best = null, bd = 1e9;
    for (var i = 0; i < SEGS.length; i++) {
      var s = SEGS[i], ok = true;
      for (var f in spec) if (s.f[f] !== spec[f]) { ok = false; break; }
      if (!ok) continue;
      var d = 0;
      for (var j = 0; j < FEATS.length; j++) {
        var g = FEATS[j];
        if (g in spec || s.f[g] === seg.f[g]) continue;
        if (PROTECT[g]) { d = 1e9; break; }
        d += (s.f[g] === '0' || seg.f[g] === '0') ? 0.5 : 1;
      }
      if (d < bd) { bd = d; best = s; }
    }
    if (bd > MAXDIST) best = null;
    chCache[key] = best;
    return best;
  }
  function resolveSpec(b, bind) {
    var spec = {};
    for (var i = 0; i < b.length; i++) {
      var f = b[i][0], v = b[i][1];
      if (typeof v === 'string') spec[f] = v;
      else {
        var val = bind[v.v];
        if (val === undefined) return null;
        if (f === 'place') { for (var k = 0; k < PLACE.length; k++) spec[PLACE[k]] = val[k]; }
        else spec[f] = v.neg ? (val === '+' ? '-' : '+') : val;
      }
    }
    return spec;
  }
  function firstMatching(b) {
    for (var i = 0; i < SEGS.length; i++) if (matchSeg(SEGS[i], { t: 'b', b: b }, {})) return SEGS[i];
    return null;
  }

  /* ================= rule notation parser ================= */
  // Standard SPE notation:  A → B / C _ D   (A,B: segment, [features], or ∅; C,D: segments, [features], C, V, C0, #, {x, y})
  function tokenize(str) {
    var s = str.normalize('NFC'), out = [], i = 0;
    function err(m) { throw new Error(m); }
    while (i < s.length) {
      var ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (s.substr(i, 2) === '->' || s.substr(i, 2) === '=>') { out.push({ k: '>' }); i += 2; continue; }
      if (ch === '→' || ch === '>' || ch === '⟶') { out.push({ k: '>' }); i++; continue; }
      if (ch === '/') { out.push({ k: '/' }); i++; continue; }
      if (ch === '_' || ch === '—') { while (s[i] === '_' || s[i] === '—') i++; out.push({ k: '_' }); continue; }
      if (ch === '#') { out.push({ k: '#' }); i++; continue; }
      if (ch === '+' && s[i + 1] !== undefined && !/[A-Za-z]/.test(s[i + 1])) { i++; continue; } // morpheme boundary: ignored
      if (ch === '{') { out.push({ k: '{' }); i++; continue; }
      if (ch === '}') { out.push({ k: '}' }); i++; continue; }
      if (ch === ',') { out.push({ k: ',' }); i++; continue; }
      if (ch === '(' || ch === ')') err('Optional elements in parentheses are not supported yet. Write the rule without them.');
      if (ch === '∅' || ch === 'Ø' || ch === '⌀' || (ch === '0' && !/[A-Za-z]/.test(s[i - 1] || ''))) { out.push({ k: '0' }); i++; continue; }
      if (ch === '[') {
        var j = s.indexOf(']', i);
        if (j < 0) err('A "[" has no matching "]".');
        out.push({ k: 'b', b: parseBundle(s.slice(i + 1, j)) }); i = j + 1; continue;
      }
      if (ch === 'C' || ch === 'V') {
        var star = false, n = 1;
        if (s[i + 1] === '0' || s[i + 1] === '₀') { star = true; n = 2; }
        out.push({ k: star ? 'star' : 'b', b: [['syl', ch === 'V' ? '+' : '-']], cv: ch }); i += n; continue;
      }
      var m = null;
      for (var a in SYMALIAS) if (a && s.substr(i, a.length) === a && SYMALIAS[a] && (!m || a.length > m.len)) {
        // prefer a real symbol when longer
        m = { sym: SYMALIAS[a], len: a.length };
      }
      for (var q = 0; q < SYMS.length; q++) if (s.substr(i, SYMS[q].length) === SYMS[q]) {
        if (!m || SYMS[q].length >= m.len) m = { sym: SYMS[q], len: SYMS[q].length };
        break;
      }
      if (m) { out.push({ k: 's', s: BY[m.sym] }); i += m.len; continue; }
      err('I don’t recognise "' + ch + '" in the rule.');
    }
    return out;
  }
  var GREEK = { 'α': 'α', 'β': 'β', 'γ': 'γ', 'δ': 'δ', 'alpha': 'α', 'beta': 'β', 'gamma': 'γ', 'delta': 'δ' };
  function parseBundle(txt) {
    var t = txt.replace(/[−–—]/g, '-').trim();
    if (!t) return [];
    var items;
    if (t.indexOf(',') >= 0 || t.indexOf(';') >= 0) items = t.split(/[,;]/);
    else items = t.split(/\s+(?=[+\-±αβγδ]|alpha|beta|gamma|delta)/);
    var out = [];
    items.forEach(function (it) {
      it = it.trim(); if (!it) return;
      var m = it.match(/^([+\-])\s*(.+)$/);
      if (m) {
        var f = ALIAS[m[2].trim().toLowerCase()];
        if (!f || f === 'place') throw new Error('Unknown feature "' + m[2].trim() + '".');
        out.push([f, m[1]]); return;
      }
      m = it.match(/^(-?)\s*(α|β|γ|δ|alpha|beta|gamma|delta)\s*(.+)$/i);
      if (m) {
        var f2 = ALIAS[m[3].trim().toLowerCase()];
        if (!f2) throw new Error('Unknown feature "' + m[3].trim() + '".');
        out.push([f2, { v: GREEK[m[2].toLowerCase()], neg: !!m[1] }]); return;
      }
      throw new Error('Each feature needs a + or − (or α): "' + it + '".');
    });
    return out;
  }
  function elemFromTok(t) {
    if (t.k === 's') return { t: 's', s: t.s };
    if (t.k === 'b') return { t: 'b', b: t.b, cv: t.cv };
    if (t.k === 'star') return { t: 'star', b: t.b, cv: t.cv };
    if (t.k === '#') return { t: '#' };
    return null;
  }
  function parseRule(str) {
    var toks = tokenize(str), p = 0;
    function peek() { return toks[p]; }
    function side() {
      var t = toks[p];
      if (!t) throw new Error('The rule is incomplete.');
      p++;
      if (t.k === '0') return null;
      if (t.k === 's') return { t: 's', s: t.s };
      if (t.k === 'b') return { t: 'b', b: t.b, cv: t.cv };
      throw new Error('Expected a sound, a [feature bundle] or ∅.');
    }
    var A = side();
    if (!peek() || peek().k !== '>') throw new Error('Expected an arrow (→ or ->).');
    p++;
    var B = side();
    var L = [], R = [];
    if (peek()) {
      if (peek().k !== '/') throw new Error('Expected "/" before the environment.');
      p++;
      var cur = L, seen = false;
      while (p < toks.length) {
        var t = toks[p++];
        if (t.k === '_') { if (seen) throw new Error('Only one "_" is allowed.'); seen = true; cur = R; continue; }
        if (t.k === '{') {
          var opts = [];
          while (p < toks.length && toks[p].k !== '}') {
            if (toks[p].k === ',') { p++; continue; }
            var e = elemFromTok(toks[p++]);
            if (!e) throw new Error('Unexpected symbol inside { }.');
            opts.push(e);
          }
          p++;
          cur.push({ t: 'alt', o: opts }); continue;
        }
        var el = elemFromTok(t);
        if (!el) throw new Error('Unexpected symbol in the environment.');
        cur.push(el);
      }
      if (!seen) throw new Error('The environment needs a "_" to show where the change happens.');
    }
    if (!A && !B) throw new Error('∅ → ∅ does nothing.');
    if (!A && B && B.t === 'b' && !firstMatching(B.b)) throw new Error('No sound matches the inserted bundle.');
    var rule = { A: A, B: B, L: L, R: R };
    rule.iter = L.concat(R).some(function (e) { return e.t === 'star'; }) && L.some(function (e) { return e.t === 'star'; });
    rule.text = ruleText(rule);
    return rule;
  }
  // "b d g → p t k / _ #" or "{b, d, g} → {p, t, k} / _ #": one rule per pair, same environment
  function expandLists(line) {
    var m = line.split('/');
    var head = m[0], env = m.length > 1 ? ' /' + m.slice(1).join('/') : '';
    var arr = head.split(/->|=>|→|⟶|>/);
    if (arr.length !== 2) return [line];
    function segs(t) {
      t = t.replace(/[{}]/g, ' ').replace(/,/g, ' ').trim();
      if (!t || /[\[\]∅Ø]/.test(t)) return null;
      var parts = t.split(/\s+/);
      if (parts.length < 2) return null;
      try { for (var i = 0; i < parts.length; i++) { var tk = tokenize(parts[i]); if (tk.length !== 1 || tk[0].k !== 's') return null; } } catch (e) { return null; }
      return parts;
    }
    var a = segs(arr[0]), b = segs(arr[1]);
    if (!a || !b) return [line];
    if (a.length !== b.length) throw new Error('The two lists of sounds have different lengths.');
    return a.map(function (x, i) { return x + ' → ' + b[i] + env; });
  }
  function parseRules(str) {
    var out = [];
    str.split(/[\n;]+/).map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (line) {
      expandLists(line).forEach(function (l) { out.push(parseRule(l)); });
    });
    return out;
  }

  /* ================= printing ================= */
  function valText(v) { return typeof v === 'string' ? (v === '-' ? '−' : '+') : ((v.neg ? '−' : '') + v.v); }
  function bundleText(b) { return '[' + b.map(function (fv) { return valText(fv[1]) + FSHOW[fv[0]]; }).join(', ') + ']'; }
  function elemText(e) {
    if (!e) return '∅';
    if (e.t === 's') return e.s.sym;
    if (e.t === '#') return '#';
    if (e.t === 'b') return e.cv && e.b.length === 1 ? e.cv : bundleText(e.b);
    if (e.t === 'star') return (e.cv || bundleText(e.b)) + '₀';
    if (e.t === 'alt') return '{' + e.o.map(elemText).join(', ') + '}';
    return '?';
  }
  function ruleText(r) {
    var s = elemText(r.A) + ' → ' + elemText(r.B);
    if (r.L.length || r.R.length) s += ' / ' + r.L.map(elemText).join(' ') + (r.L.length ? ' ' : '') + '_' + (r.R.length ? ' ' : '') + r.R.map(elemText).join(' ');
    return s;
  }

  /* ================= rule application ================= */
  function mR(w, pos, els, k, bind) {
    if (k === els.length) return bind;
    var e = els[k], b2;
    if (e.t === '#') return pos === w.length ? mR(w, pos, els, k + 1, bind) : null;
    if (e.t === 'star') {
      var r = mR(w, pos, els, k + 1, bind); if (r) return r;
      if (pos < w.length && (b2 = matchSeg(w[pos], { t: 'b', b: e.b }, bind))) return mR(w, pos + 1, els, k, b2);
      return null;
    }
    if (e.t === 'alt') {
      for (var i = 0; i < e.o.length; i++) { var r2 = mR(w, pos, [e.o[i]].concat(els.slice(k + 1)), 0, bind); if (r2) return r2; }
      return null;
    }
    if (pos >= w.length) return null;
    b2 = matchSeg(w[pos], e, bind);
    return b2 ? mR(w, pos + 1, els, k + 1, b2) : null;
  }
  function mL(w, pos, els, k, bind) { // k counts from the end
    if (k < 0) return bind;
    var e = els[k], b2;
    if (e.t === '#') return pos === -1 ? mL(w, pos, els, k - 1, bind) : null;
    if (e.t === 'star') {
      var r = mL(w, pos, els, k - 1, bind); if (r) return r;
      if (pos >= 0 && (b2 = matchSeg(w[pos], { t: 'b', b: e.b }, bind))) return mL(w, pos - 1, els, k, b2);
      return null;
    }
    if (e.t === 'alt') {
      for (var i = 0; i < e.o.length; i++) { var a = els.slice(0, k).concat([e.o[i]]); var r2 = mL(w, pos, a, a.length - 1, bind); if (r2) return r2; }
      return null;
    }
    if (pos < 0) return null;
    b2 = matchSeg(w[pos], e, bind);
    return b2 ? mL(w, pos - 1, els, k - 1, b2) : null;
  }
  function outSeg(r, seg, bind) {
    if (!r.B) return 'del';
    if (r.B.t === 's') return r.B.s;
    var spec = resolveSpec(r.B.b, bind);
    if (!spec) return null;
    return changeSeg(seg, spec);
  }
  function insSeg(r, bind) {
    if (r.B.t === 's') return r.B.s;
    var spec = resolveSpec(r.B.b, bind);
    if (!spec) return null;
    return firstMatching(Object.keys(spec).map(function (f) { return [f, spec[f]]; }));
  }
  // returns new word (array of segs), or null if the rule asks for a sound that doesn't exist
  function apply(r, w) {
    var i, b;
    if (!r.A) { // insertion
      var ins = [];
      for (i = 0; i <= w.length; i++) {
        b = mL(w, i - 1, r.L, r.L.length - 1, {});
        if (b) b = mR(w, i, r.R, 0, b);
        if (b) { var s = insSeg(r, b); if (!s) return null; ins.push([i, s]); }
      }
      if (!ins.length) return w;
      var o = [], k = 0;
      for (i = 0; i <= w.length; i++) {
        while (k < ins.length && ins[k][0] === i) o.push(ins[k++][1]);
        if (i < w.length) o.push(w[i]);
      }
      return o;
    }
    if (r.iter) {
      var cur = w.slice();
      for (i = 0; i < cur.length; i++) {
        b = matchSeg(cur[i], r.A, {});
        if (b) b = mL(cur, i - 1, r.L, r.L.length - 1, b);
        if (b) b = mR(cur, i + 1, r.R, 0, b);
        if (!b) continue;
        var t = outSeg(r, cur[i], b);
        if (!t) return null;
        if (t === 'del') { cur.splice(i, 1); i--; } else cur[i] = t;
      }
      return cur;
    }
    var out = [], changed = false;
    for (i = 0; i < w.length; i++) {
      b = matchSeg(w[i], r.A, {});
      if (b) b = mL(w, i - 1, r.L, r.L.length - 1, b);
      if (b) b = mR(w, i + 1, r.R, 0, b);
      if (!b) { out.push(w[i]); continue; }
      var t2 = outSeg(r, w[i], b);
      if (!t2) return null;
      if (t2 !== 'del') out.push(t2);
      if (t2 !== w[i]) changed = true;
    }
    return changed ? out : w;
  }
  function applyAll(rules, w) {
    for (var i = 0; i < rules.length && w; i++) w = apply(rules[i], w);
    return w;
  }
  function str(w) { return w ? w.map(function (s) { return s.sym; }).join('') : '∗'; }
  function same(a, b) { if (a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
  function word(text) { // IPA string -> segs
    var t = tokenize(text.replace(/[\[\]\/\.\-ˈˌ]/g, ''));
    return t.map(function (x) { if (x.k !== 's') throw new Error('Not a sound: ' + text); return x.s; });
  }

  root.__PGcore = {
    FEATS: FEATS, FSHOW: FSHOW, SEGS: SEGS, BY: BY, isV: isV, matchSeg: matchSeg, changeSeg: changeSeg,
    parseRule: parseRule, parseRules: parseRules, ruleText: ruleText, bundleText: bundleText, elemText: elemText,
    apply: apply, applyAll: applyAll, str: str, same: same, word: word, firstMatching: firstMatching
  };
})(typeof window !== 'undefined' ? window : globalThis);
