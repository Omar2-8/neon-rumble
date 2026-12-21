// Shared by every game page: one live session per browser.
// All tabs share a random client id (localStorage); the server lets only the newest tab keep the connection and tells
// the older tab 'replaced'. That tab stops reconnecting and shows a notice, and "Use this tab" takes the session back.
(function () {
  const RE = /^[A-Za-z0-9_-]{8,64}$/;
  let cid = null;
  try { cid = localStorage.getItem('nr-cid'); } catch { }
  if (!cid || !RE.test(cid)) {
    const b = new Uint8Array(18); crypto.getRandomValues(b); // works on plain http too, unlike crypto.randomUUID
    cid = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_');
    try { localStorage.setItem('nr-cid', cid); } catch { }
  }

  function showReplaced(onUse) {
    if (document.pointerLockElement) document.exitPointerLock();
    if (document.getElementById('nr-replaced')) return;
    const d = document.createElement('div');
    d.id = 'nr-replaced';
    d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(5,6,12,.92);color:#fff;font:16px system-ui,sans-serif;text-align:center';
    d.innerHTML = '<div style="max-width:380px;padding:24px"><h2 style="margin:0 0 10px">Open in another tab</h2>' +
      '<p style="margin:0 0 18px;opacity:.8">Neon Rumble is running in another tab of this browser, and only one tab can play at a time. Your session moved there.</p>' +
      '<button style="font:inherit;padding:10px 22px;border:0;border-radius:8px;background:#3bd1ff;color:#001018;font-weight:700;cursor:pointer">Use this tab</button></div>';
    d.querySelector('button').onclick = () => { d.remove(); onUse(); };
    document.body.appendChild(d);
  }

  // phones and tablets get on-screen controls; a desktop never requests the file. Resolves to the module, or null if it failed to load
  const touch = matchMedia('(pointer: coarse)').matches ? import('/touch.js').catch(() => null) : null;
  window.NR = { cid, touch, showReplaced, wsUrl: path => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}?cid=${encodeURIComponent(cid)}` };
})();
