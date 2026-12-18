(() => {
  'use strict';
  if (window.__spAutoNext) return;
  window.__spAutoNext = true;
  const IS_TOP = window === window.top;
  const DELAY_MS = 2500;          // wait after video ends before clicking Next
  const ARM_MS = 20000;           // after clicking Next, try to auto-play new video for this long
  const VER = 'v5.1';
  const K_ON = 'spAutoNext.on';
  const ls = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} },
    del: (k) => { try { localStorage.removeItem(k); } catch (e) {} },
  };
  let enabled = ls.get(K_ON) !== '0';
  let armedUntil = 0;
  let timer = null;
  let missTimer = null;
  let panel, label;

  // The document plus every open shadow root inside it.
  function roots(doc) {
    const out = [doc];
    const walk = (root) => root.querySelectorAll('*').forEach((el) => {
      if (el.shadowRoot) { out.push(el.shadowRoot); walk(el.shadowRoot); }
    });
    walk(doc);
    return out;
  }
  const queryAll = (doc, sel) => roots(doc).flatMap((r) => [...r.querySelectorAll(sel)]);

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity) > 0.05;
  };
  const isDisabled = (el) => {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return true;
    const cl = el.classList;
    return !!cl && (cl.contains('disabled') || cl.contains('is-disabled') || cl.contains('btn-disabled'));
  };


  const GOOD = /\bnext\b|next-|-next|_next|next_|chevron.?right|arrow.?right|arrow_forward|angle.?right|navigate_next|keyboard_arrow_right|caret.?right|right.?arrow/;
  const WEAK = /forward/;
  const ARROWS = /^(›|»|→|⟶|❯|❱|▶|►|>|>>|next\s*[›»→>]?)$/i;
  const BAD = /prev|previous|\bback\b|go.?back|arrow.?left|chevron.?left|angle.?left|caret.?left|navigate_before|arrow_back|rewind|replay|seek|\b10\s?s\b|\b5\s?s\b|skip.?ad/;

  function findNextByHeuristic(doc) {
    const vids = queryAll(doc, 'video').filter(visible);
    const vr = vids.length ? vids[0].getBoundingClientRect() : null;
    const vw = doc.defaultView.innerWidth;
    let best = null, bestScore = 0;
    queryAll(doc, 'button,a,[role=button],[onclick],[tabindex],.btn,i,span,svg,mat-icon,img,div,li').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 8 || r.width > 240 || r.height > 150) return;
      if (!visible(el) || isDisabled(el)) return;
      const sig = ((el.getAttribute('aria-label') || '') + ' ' + (el.title || '') + ' ' + (el.alt || '') + ' ' +
        (el.id || '') + ' ' + (el.textContent || '').slice(0, 40) + ' ' + el.outerHTML.slice(0, 350)).toLowerCase();
      const txt = (el.textContent || '').trim();
      const exact = /^next\b[\s›»→>]*$/i.test(txt) && txt.length <= 12;
      if (!exact && BAD.test(sig)) return;
      let score = 0;
      if (exact) score += 20;
      else if (GOOD.test(sig) || ARROWS.test(txt)) score += 10; else if (WEAK.test(sig)) score += 4; else return;
      if (vr && r.top >= vr.bottom - 30) score += 2;
      if (r.left > vw * 0.5) score += 2;
      if (/button|a/.test(el.tagName.toLowerCase()) || el.getAttribute('role') === 'button') score += 1;
      if (score > bestScore || (score === bestScore && best && r.width * r.height < best.getBoundingClientRect().width * best.getBoundingClientRect().height)) {
        best = el; bestScore = score;
      }
    });
    return bestScore >= 10 ? best : null;
  }

  // Fallback: any visible element whose own text is exactly "Next".
  function findByText(doc) {
    let best = null, bestPos = -1;
    for (const r of roots(doc)) {
      for (const el of r.querySelectorAll('*')) {
        if (![...el.childNodes].some((n) => n.nodeType === 3 && /^\s*next\s*$/i.test(n.nodeValue))) continue;
        const t = el.closest('button,a,[role=button],[onclick]') || el;
        if (!visible(t) || isDisabled(t)) continue;
        const b = t.getBoundingClientRect();
        const pos = b.top * 10 + b.left;
        if (pos > bestPos) { best = t; bestPos = pos; }
      }
    }
    return best;
  }

  function findNext(doc) {
    return findNextByHeuristic(doc) || findByText(doc);
  }

  function questionOnScreen(doc) {
    return queryAll(doc, 'input[type=radio],input[type=checkbox],[role=dialog],[role=alertdialog],.modal.show,.modal.in,.cdk-overlay-pane,.swal2-popup,.mat-dialog-container').some(visible);
  }

  function status(t, bad) {
    if (!label) return;
    label.textContent = t;
    panel.style.background = bad ? '#8a1c1c' : (enabled ? '#1b5e20' : '#444');
  }

  function clickEl(el) {
    const t = el.closest('button,a,[role=button]') || el;
    try { t.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    t.click();
    armedUntil = Date.now() + ARM_MS;
  }
  const tryHere = () => { const el = findNext(document); if (el) { clickEl(el); return true; } return false; };
  const toFrames = (msg) => queryAll(document, 'iframe,frame').forEach((f) => { try { f.contentWindow.postMessage(msg, '*'); } catch (e) {} });

  function debugInfo() {
    const nextish = queryAll(document, '*').filter((e) => /next/i.test((e.textContent || '').slice(0, 60)) && e.children.length < 4).length;
    return VER + ' vid:' + queryAll(document, 'video').length + ' frm:' + queryAll(document, 'iframe,frame').length + ' txt:' + nextish;
  }

  function doNext() {
    timer = null;
    if (!enabled) return;
    if (questionOnScreen(document)) { status('AutoNext ON · waiting for your answer'); timer = setTimeout(doNext, 2000); return; }
    if (tryHere()) { status('AutoNext ON ✓'); toFrames({ spAutoNext: 'arm' }); return; }
    // Next may sit inside the player's frame: ask every frame to click it.
    toFrames({ spAutoNext: 'click' });
    clearTimeout(missTimer);
    missTimer = setTimeout(() => status('AutoNext: Next not found [' + debugInfo() + ']', true), 2000);
  }

  function onEnded() {
    // Inside an embedded player (YouTube/Vimeo iframe): never click there, just tell the main page.
    if (!IS_TOP) { window.top.postMessage({ spAutoNext: 'ended' }, '*'); return; }
    if (!enabled || timer) return;
    status('AutoNext ON · next video in ' + (DELAY_MS / 1000) + 's');
    timer = setTimeout(doNext, DELAY_MS);
  }

  function hook(v) {
    if (v.__spHooked) return;
    v.__spHooked = true;
    v.__spFired = false;
    v.addEventListener('ended', () => { if (!v.__spFired) { v.__spFired = true; onEnded(); } });
    v.addEventListener('timeupdate', () => {
      if (v.duration > 5 && !v.__spFired && v.currentTime >= v.duration - 0.2) { v.__spFired = true; onEnded(); }
      if (v.__spFired && v.currentTime < v.duration - 3) v.__spFired = false;
    });
    v.addEventListener('emptied', () => { v.__spFired = false; });
    v.addEventListener('loadedmetadata', () => { v.__spFired = false; });
  }

  function scan() {
    queryAll(document, 'video').forEach((v) => {
      hook(v);
      if (Date.now() < armedUntil && enabled && v.paused && v.currentTime < 1 && v.readyState >= 2 && !questionOnScreen(document)) {
        v.play().catch(() => { if (IS_TOP) status('Press play once (browser blocked autoplay)', true); });
      }
    });
  }

  // Auto-fit: make the page lay itself out at the phone's own width, whatever the screen size.
  function ensureViewport() {
    if (!IS_TOP || !document.head) return;
    const want = 'width=device-width, initial-scale=1';
    let m = document.querySelector('meta[name=viewport]');
    if (!m) {
      m = document.createElement('meta');
      m.name = 'viewport';
      m.content = want;
      document.head.appendChild(m);
    } else if (!/width\s*=\s*device-width/i.test(m.content)) {
      m.content = want;
    }
  }
  try { new MutationObserver(ensureViewport).observe(document.documentElement, { childList: true }); } catch (e) {}
  ensureViewport();

  // Hide the player's hint boxes such as "Pause (Ctrl+Alt+P)". Only the hint text box is hidden, never a button.
  const HINT = /ctrl\s*\+\s*alt\s*\+/i;
  const CLICKABLE = 'button,a,input,select,textarea,[role=button],[onclick]';
  function hideHints() {
    hintQueued = false;
    if (!document.body) return;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
    let n;
    while ((n = w.nextNode())) {
      if (!HINT.test(n.nodeValue)) continue;
      let el = n.parentElement;
      if (!el || el.closest(CLICKABLE)) continue;           // text inside a button: leave it alone
      const txt = el.textContent.trim();
      while (el.parentElement && el.parentElement !== document.body && el.parentElement.textContent.trim() === txt &&
             !el.parentElement.matches(CLICKABLE) && !el.parentElement.querySelector(CLICKABLE)) el = el.parentElement;
      if (el.style.getPropertyValue('visibility') !== 'hidden') el.style.setProperty('visibility', 'hidden', 'important');
    }
  }
  let hintQueued = false;
  const queueHints = () => { if (!hintQueued) { hintQueued = true; setTimeout(hideHints, 30); } };
  try {
    new MutationObserver(queueHints).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['style', 'class'] });
  } catch (e) {}

  function buildPanel() {
    if (!IS_TOP || !document.body || panel) return;
    panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;left:50%;top:18%;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;padding:3px 10px;border-radius:14px;color:#fff;font:11px/1.2 system-ui,sans-serif;box-shadow:0 1px 4px #0005;cursor:pointer;user-select:none;opacity:.85;white-space:nowrap';
    label = document.createElement('span');
    panel.append(label);
    document.body.appendChild(panel);
    status(enabled ? 'AutoNext ON' : 'AutoNext OFF');
    panel.onclick = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      enabled = !enabled; ls.set(K_ON, enabled ? '1' : '0'); status(enabled ? 'AutoNext ON' : 'AutoNext OFF');
    };
  }


  window.addEventListener('message', (e) => {
    const m = e.data && e.data.spAutoNext;
    if (!m) return;
    if (m === 'ended' && IS_TOP) onEnded();
    else if (m === 'click') {
      if (tryHere()) window.top.postMessage({ spAutoNext: 'clicked' }, '*');
      else toFrames({ spAutoNext: 'click' });
    } else if (m === 'clicked' && IS_TOP) {
      clearTimeout(missTimer);
      armedUntil = Date.now() + ARM_MS;
      toFrames({ spAutoNext: 'arm' });
      status('AutoNext ON ✓');
    } else if (m === 'arm') {
      armedUntil = Date.now() + ARM_MS;
      toFrames({ spAutoNext: 'arm' });
    }
  });

  setInterval(() => { ensureViewport(); buildPanel(); scan(); queueHints(); }, 1000);
})();
