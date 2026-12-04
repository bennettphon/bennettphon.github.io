/* Hover (or tap) any Chinese word on the page to see its modern Korean reading.
   Each run of Han characters (a word, such as the three characters of 'Eastern Min') is wrapped in <span class="hz"> and read as a whole:
   the main reading of each character (assets/data/hangul.json, from Unicode's Unihan kHangul), with the
   initial-sound rule applied (a word-initial r- becomes n- or silent, as in modern South Korean). The readings load on the first hover.
   Elements marked data-no-ko are skipped. */
(function(){
  var HAN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]|[\uD840-\uD88D][\uDC00-\uDFFF]/;
  var HAN_RUNS = /((?:[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]|[\uD840-\uD88D][\uDC00-\uDFFF])+)/g;
  var HAN_CHARS = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]|[\uD840-\uD88D][\uDC00-\uDFFF]/g;
  var SKIP = {SCRIPT:1, STYLE:1, NOSCRIPT:1, TEXTAREA:1, INPUT:1, SELECT:1, OPTION:1, TITLE:1};
  var src = (document.currentScript && document.currentScript.src) || location.href;
  var dataUrl = new URL('../data/hangul.json', src).href;
  var map = null, loading = null, tip = null, current = null;

  function skipped(el){
    for (; el && el !== document.body; el = el.parentNode) {
      if (el.nodeType !== 1) continue;
      if (SKIP[el.nodeName] || el.namespaceURI === 'http://www.w3.org/2000/svg') return true;
      if (el.classList.contains('hz') || el.hasAttribute('data-no-ko')) return true;
    }
    return false;
  }

  function wrapText(node){
    if (!node.parentNode) return;
    var text = node.nodeValue;
    if (!HAN.test(text) || skipped(node.parentNode)) return;
    var frag = document.createDocumentFragment();
    text.split(HAN_RUNS).forEach(function(part){
      if (!part) return;
      if (HAN.test(part)) {
        var s = document.createElement('span');
        s.className = 'hz';
        s.textContent = part;
        frag.appendChild(s);
      } else {
        frag.appendChild(document.createTextNode(part));
      }
    });
    node.parentNode.replaceChild(frag, node);
  }

  function wrapAll(root){
    if (root.nodeType === 3) { wrapText(root); return; }
    if (root.nodeType !== 1 || skipped(root)) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [], n;
    while ((n = walker.nextNode())) if (HAN.test(n.nodeValue)) nodes.push(n);
    nodes.forEach(wrapText);
  }

  /* Hangul syllable arithmetic: [initial, medial, final] */
  function jamo(ch){
    var c = ch.charCodeAt(0) - 0xAC00;
    return (c >= 0 && c < 11172) ? [Math.floor(c / 588), Math.floor(c % 588 / 28), c % 28] : null;
  }
  function syllable(p){ return String.fromCharCode(0xAC00 + p[0] * 588 + p[1] * 28 + p[2]); }
  var Y_ALL = {2:1, 6:1, 7:1, 12:1, 17:1, 20:1};   /* ya yeo ye yo yu i */
  var Y_N = {6:1, 12:1, 17:1, 20:1};               /* yeo yo yu i */

  /* the reading of a whole word: each character's main reading, with the initial-sound rule */
  function readWord(word){
    var out = [];
    var chars = word.match(HAN_CHARS) || [];
    for (var i = 0; i < chars.length; i++) {
      var all = map[chars[i]];
      if (!all) return null;
      var syl = all.split('\u00B7')[0], p = jamo(syl);
      if (p) {
        if (i === 0) {
          if (p[0] === 5) p[0] = Y_ALL[p[1]] ? 11 : 2;   /* r- at the start: ri -> i, ra -> na */
          else if (p[0] === 2 && Y_N[p[1]]) p[0] = 11;   /* n- before i, y-: ni -> i */
        } else if (p[0] === 5 && p[2] === 8 && (p[1] === 6 || p[1] === 17)) {
          var q = jamo(out[i - 1]);                      /* ryeol, ryul after a vowel or n: yeol, yul */
          if (q && (q[2] === 0 || q[2] === 4)) p[0] = 11;
        }
        syl = syllable(p);
      }
      out.push(syl);
    }
    return out.join('');
  }

  function load(){
    if (!loading) {
      loading = fetch(dataUrl).then(function(r){ return r.json(); })
        .then(function(m){ map = m; return m; })
        .catch(function(){ map = {}; return map; });
    }
    return loading;
  }

  function place(el){
    var r = el.getBoundingClientRect();
    tip.style.left = (r.left + r.width / 2) + 'px';
    tip.style.top = r.top + 'px';
    tip.classList.toggle('below', r.top < 90);   /* under the sticky tab bar: show it below instead */
    if (tip.classList.contains('below')) tip.style.top = r.bottom + 'px';
  }

  function show(el){
    current = el;
    load().then(function(){
      if (current !== el) return;
      var ko = readWord(el.textContent);
      if (!ko) { hide(); return; }
      tip.textContent = ko;
      place(el);
      tip.classList.add('on');
    });
  }
  function hide(){ current = null; if (tip) tip.classList.remove('on'); }

  function init(){
    var css = document.createElement('style');
    css.textContent =
      '#ko-tip{position:fixed;z-index:1000;pointer-events:none;opacity:0;transform:translate(-50%,calc(-100% - 6px));' +
      'transition:opacity .12s;padding:3px 8px;border-radius:6px;background:#182234;color:#fff;' +
      'font:500 13px/1.35 "Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif;letter-spacing:.02em;' +
      'max-width:min(22em,90vw);width:max-content;writing-mode:horizontal-tb;box-shadow:0 4px 14px rgba(0,0,0,.25)}' +
      '#ko-tip.below{transform:translate(-50%,6px)}' +
      '#ko-tip.on{opacity:1}';
    document.head.appendChild(css);
    tip = document.createElement('div');
    tip.id = 'ko-tip';
    tip.setAttribute('role', 'tooltip');
    tip.setAttribute('lang', 'ko');
    document.body.appendChild(tip);

    wrapAll(document.body);
    new MutationObserver(function(muts){
      muts.forEach(function(m){
        if (m.type === 'characterData') wrapText(m.target);
        else m.addedNodes.forEach(function(n){ if (n !== tip) wrapAll(n); });
      });
    }).observe(document.body, {childList:true, characterData:true, subtree:true});

    document.addEventListener('mouseover', function(e){
      var el = e.target.closest && e.target.closest('.hz');
      if (el) show(el); else if (current) hide();
    });
    document.addEventListener('mouseout', function(e){
      if (e.target.closest && e.target.closest('.hz') && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.hz'))) hide();
    });
    window.addEventListener('scroll', hide, {passive:true});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
