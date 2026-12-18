(() => {
  'use strict';
  if (window.__spAutoNext) return;
  window.__spAutoNext = true;
  const IS_TOP = window === window.top;
  const DELAY_MS = 2500;          // wait after video ends before clicking Next
  const ARM_MS = 20000;           // after clicking Next, try to auto-play new video for this long
  const VER = 'v7';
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
  const queryAll = (doc, sel) => {
    const out = [];
    roots(doc).forEach((r) => { const l = r.querySelectorAll(sel); for (let i = 0; i < l.length; i++) out.push(l[i]); });
    return out;
  };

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

  let armId = 0, armStart = 0, playTries = 0, lastPlayTry = 0;
  function arm() {
    const now = Date.now();
    if (now - armStart > 3000) { armId++; armStart = now; playTries = 0; lastPlayTry = 0; }
    armedUntil = now + ARM_MS;
  }

  function clickEl(el) {
    const t = el.closest('button,a,[role=button]') || el;
    try { t.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    t.click();
    arm();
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

  // The player's own Play button, only while it says "Play" (never "Pause"/"Replay"), so a playing slide is never paused.
  function findPlayButton(doc) {
    const list = queryAll(doc, 'button,[role=button],[aria-label],[title]');
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (panel && panel.contains(el)) continue;
      const lab = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('data-tooltip') ||
        (el.children.length === 0 ? el.textContent : '') || '').trim();
      if (!/^play\b/i.test(lab) || /pause|replay|again|speed|rate|list|store|from|all/i.test(lab)) continue;
      if (el.getAttribute('aria-pressed') === 'true') continue;
      if (visible(el) && !isDisabled(el)) return el;
    }
    return null;
  }
  // True only while the new slide has not started at all: nothing playing, nothing played past 1 s, nothing ended.
  // (So a slide that already played to the end is never replayed.)
  const notStarted = (doc) => !timer && queryAll(doc, 'video,audio').every((m) => m.paused && !m.ended && m.currentTime < 1);
  const hasSource = (v) => !!(v.currentSrc || v.src || v.querySelector('source'));

  function scan() {
    const now = Date.now();
    const armed = now < armedUntil && enabled && !questionOnScreen(document);
    queryAll(document, 'video').forEach((v) => {
      hook(v);
      // Phones often load only the video's details first, so don't wait for it to be "ready"; play() loads it.
      if (armed && v.paused && v.currentTime < 1 && !v.ended && hasSource(v) && v.__spArm !== armId) {
        v.__spArm = armId;
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      }
    });
    // Slide still paused 3 s after Next: press the player's Play button (at most twice, 4 s apart).
    if (armed && now - armStart > 3000 && playTries < 2 && now - lastPlayTry > 4000 && notStarted(document)) {
      const b = findPlayButton(document);
      if (b) {
        playTries++; lastPlayTry = now;
        try { b.click(); } catch (e) {}
        if (IS_TOP) status('AutoNext ON ✓ ▶');
      }
    }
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
      arm();
      toFrames({ spAutoNext: 'arm' });
      status('AutoNext ON ✓');
    } else if (m === 'arm') {
      arm();
      toFrames({ spAutoNext: 'arm' });
    }
  });

  setInterval(() => { ensureViewport(); buildPanel(); scan(); }, 1000);
})();
