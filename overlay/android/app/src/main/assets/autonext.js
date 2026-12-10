(() => {
  'use strict';
  if (window.__spAutoNext) return;
  window.__spAutoNext = true;
  const IS_TOP = window === window.top;
  const DELAY_MS = 2500;          // wait after video ends before clicking Next
  const ARM_MS = 20000;           // after clicking Next, try to auto-play new video for this long
  const K_ON = 'spAutoNext.on', K_SEL = 'spAutoNext.sel';
  const ls = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} },
    del: (k) => { try { localStorage.removeItem(k); } catch (e) {} },
  };
  let enabled = ls.get(K_ON) !== '0';
  let teaching = false;
  let armedUntil = 0;
  let timer = null;
  let panel, label;

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity) > 0.05;
  };
  const isDisabled = (el) =>
    el.disabled || el.getAttribute('aria-disabled') === 'true' || /disabled/i.test(el.className && el.className.toString());

  function cssPath(el) {
    const parts = [];
    while (el && el.nodeType === 1 && el !== document.body) {
      if (el.id && !/\d{4,}/.test(el.id)) { parts.unshift('#' + CSS.escape(el.id)); break; }
      let i = 1, s = el;
      while ((s = s.previousElementSibling)) if (s.tagName === el.tagName) i++;
      parts.unshift(el.tagName.toLowerCase() + ':nth-of-type(' + i + ')');
      el = el.parentElement;
    }
    return parts.join(' > ');
  }

  const GOOD = /\bnext\b|next-|-next|_next|next_|chevron.?right|arrow.?right|arrow_forward|angle.?right|navigate_next|keyboard_arrow_right|caret.?right|right.?arrow/;
  const WEAK = /forward/;
  const BAD = /prev|previous|\bback\b|go.?back|arrow.?left|chevron.?left|angle.?left|caret.?left|navigate_before|arrow_back|rewind|replay|seek|\b10\s?s\b|\b5\s?s\b|skip.?ad/;

  function findNextByHeuristic(doc) {
    const vids = [...doc.querySelectorAll('video')].filter(visible);
    const vr = vids.length ? vids[0].getBoundingClientRect() : null;
    const vw = doc.defaultView.innerWidth;
    let best = null, bestScore = 0;
    doc.querySelectorAll('button,a,[role=button],[onclick],[tabindex],.btn,i,span,svg,mat-icon,img,div,li').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.width > 240 || r.height > 150) return;
      if (!visible(el) || isDisabled(el)) return;
      const sig = ((el.getAttribute('aria-label') || '') + ' ' + (el.title || '') + ' ' + (el.alt || '') + ' ' +
        (el.id || '') + ' ' + (el.textContent || '').slice(0, 40) + ' ' + el.outerHTML.slice(0, 350)).toLowerCase();
      if (BAD.test(sig)) return;
      let score = 0;
      if (GOOD.test(sig)) score += 10; else if (WEAK.test(sig)) score += 4; else return;
      if (vr && r.top >= vr.bottom - 30) score += 2;
      if (r.left > vw * 0.5) score += 2;
      if (/button|a/.test(el.tagName.toLowerCase()) || el.getAttribute('role') === 'button') score += 1;
      if (score > bestScore || (score === bestScore && best && r.width * r.height < best.getBoundingClientRect().width * best.getBoundingClientRect().height)) {
        best = el; bestScore = score;
      }
    });
    return bestScore >= 10 ? best : null;
  }

  function findNext(doc) {
    const saved = ls.get(K_SEL);
    if (saved) {
      try { const el = doc.querySelector(saved); if (el && visible(el) && !isDisabled(el)) return el; } catch (e) {}
    }
    return findNextByHeuristic(doc);
  }

  function questionOnScreen(doc) {
    const q = [...doc.querySelectorAll('input[type=radio],input[type=checkbox],[role=dialog],[role=alertdialog],.modal.show,.modal.in,.cdk-overlay-pane,.swal2-popup,.mat-dialog-container')];
    return q.some(visible);
  }

  function status(t, bad) {
    if (!label) return;
    label.textContent = t;
    panel.style.background = bad ? '#8a1c1c' : (enabled ? '#1b5e20' : '#444');
  }

  function doNext() {
    timer = null;
    if (!enabled) return;
    if (questionOnScreen(document)) { status('Question on screen - waiting…'); timer = setTimeout(doNext, 2000); return; }
    const el = findNext(document);
    if (el) {
      armedUntil = Date.now() + ARM_MS;
      el.scrollIntoView({ block: 'nearest' });
      el.click();
      status('✓ Next clicked');
      return;
    }
    status('Next button not found - tap "Teach"', true);
  }

  function onEnded() {
    // Inside an embedded player (YouTube/Vimeo iframe): never click there, just tell the main page.
    if (!IS_TOP) { window.top.postMessage({ spAutoNext: 'ended' }, '*'); return; }
    if (!enabled || timer) return;
    status('Video ended - next in ' + (DELAY_MS / 1000) + 's (tap pill to cancel)');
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
    document.querySelectorAll('video').forEach((v) => {
      hook(v);
      if (Date.now() < armedUntil && enabled && v.paused && v.currentTime < 1 && v.readyState >= 2 && !questionOnScreen(document)) {
        v.play().catch(() => { if (IS_TOP) status('Press play once (browser blocked autoplay)', true); });
      }
    });
  }

  function buildPanel() {
    if (!IS_TOP || !document.body || panel) return;
    panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:2147483647;display:flex;gap:6px;align-items:center;padding:6px 10px;border-radius:20px;color:#fff;font:13px/1.2 system-ui,sans-serif;box-shadow:0 2px 8px #0006;cursor:pointer;user-select:none';
    label = document.createElement('span');
    const teach = document.createElement('span');
    teach.textContent = '⚙ Teach';
    teach.style.cssText = 'padding:2px 8px;border-radius:12px;background:#ffffff33';
    panel.append(label, teach);
    document.body.appendChild(panel);
    status(enabled ? 'AutoNext ON' : 'AutoNext OFF');
    label.onclick = () => {
      if (timer) { clearTimeout(timer); timer = null; status('Cancelled this time'); return; }
      enabled = !enabled; ls.set(K_ON, enabled ? '1' : '0'); status(enabled ? 'AutoNext ON' : 'AutoNext OFF');
    };
    teach.onclick = (e) => {
      e.stopPropagation(); teaching = true; status('Now click the NEXT arrow once…');
    };
  }

  document.addEventListener('click', (e) => {
    if (!teaching || (panel && panel.contains(e.target))) return;
    teaching = false;
    let el = e.target.closest('button,a,[role=button],[onclick]') || e.target;
    ls.set(K_SEL, cssPath(el));
    status('✓ Learned the Next button');
  }, true);

  window.addEventListener('message', (e) => {
    if (IS_TOP && e.data && e.data.spAutoNext === 'ended') onEnded();
  });

  setInterval(() => { buildPanel(); scan(); }, 1000);
})();
