// On-screen controls and small-screen HUD for phones and tablets. session.js loads this file only when the main pointer
// is a finger, so a desktop never downloads it. Nothing here runs per frame: only on touch events.
const CSS = `
html.touch { --b: clamp(46px, 15vmin, 84px); --sl: env(safe-area-inset-left, 0px); --sr: env(safe-area-inset-right, 0px); --sb: env(safe-area-inset-bottom, 0px); touch-action: manipulation; }
.touch body { overscroll-behavior: none; -webkit-user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
.touch input { -webkit-user-select: text; user-select: text; }
/* blurring the live 3D picture behind every plate is expensive on a phone GPU */
.touch .glass, .touch .panel, .touch #lowhp, .touch #death { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }
#touch, #touch div { position: absolute; touch-action: none; }
#touch { inset: 0; }
#touch .look { inset: 0; pointer-events: auto; }
#touch .zone { left: 0; bottom: 0; width: 42%; height: 78%; pointer-events: auto; }
#touch .base { left: calc(var(--sl) + var(--b) * .6); bottom: calc(var(--sb) + var(--b) * .5); width: calc(var(--b) * 2); height: calc(var(--b) * 2); box-sizing: border-box; border-radius: 50%; border: 2px solid rgba(255,255,255,.28); background: rgba(8,10,14,.22); }
#touch .knob { left: 50%; top: 50%; width: calc(var(--b) * .8); height: calc(var(--b) * .8); margin: calc(var(--b) * -.4); border-radius: 50%; background: rgba(255,255,255,.34); }
#touch .steer { height: calc(var(--b) * 1.1); border-radius: 99px; width: calc(var(--b) * 2.6); }
#touch .steer::before, #touch .steer::after { content: '◀'; position: absolute; left: 10%; top: 50%; transform: translateY(-50%); font-size: 15px; opacity: .7; }
#touch .steer::after { left: auto; right: 10%; content: '▶'; }
#touch .tb { right: calc(var(--sr) + var(--b) * var(--x)); bottom: calc(var(--sb) + var(--b) * var(--y)); width: calc(var(--b) * var(--s, 1)); height: calc(var(--b) * var(--s, 1)); display: grid; place-items: center; box-sizing: border-box;
  border-radius: 50%; border: 2px solid rgba(255,255,255,.3); background: rgba(8,10,14,.42); color: #fff; font-size: calc(var(--b) * .2); font-weight: 800; letter-spacing: .5px; pointer-events: auto; }
#touch .tb.top { bottom: auto; top: 10px; right: calc(var(--sr) + 10px + 50px * var(--x)); width: 44px; height: 44px; border-radius: 8px; font-size: 11px; }
#touch .tb.main { border-color: var(--acc); font-size: calc(var(--b) * .3); }
#touch .tb.on { background: var(--acc); color: #111; }
#touch .tb.sd { display: none; } .touch[data-mode=snd] #touch .tb.sd { display: grid; } .touch[data-mode=knife] #touch .tb.gun { display: none; }
#touch .rot { display: none; top: 64px; left: 50%; transform: translateX(-50%); white-space: nowrap; padding: 6px 14px; font-size: 12px; background: rgba(8,10,14,.75); }
.touch .panel { min-width: 0; width: min(560px, 94vw); box-sizing: border-box; }
.touch #pause { touch-action: pan-y; } .touch #pause select { min-width: 0; font-size: 16px; }
.touch .boards { flex-wrap: wrap; } .touch .boards > div { min-width: 220px; }
.touch .nomob, .touch .arsenal { display: none !important; }
/* shooter: the ammo plate opens the weapon list, tap a gun to take it */
.touch #ammobox { pointer-events: auto; touch-action: none; }
.touch #wbar { display: none; } .touch.wopen #wbar { display: flex; flex-wrap: wrap; justify-content: center; bottom: auto; top: 50%; transform: translate(-50%, -50%); width: min(560px, 90vw); gap: 6px; }
.touch #wbar div { pointer-events: auto; touch-action: none; padding: 13px 14px; font-size: 13px; opacity: 1; } .touch #wbar b { display: none; }
.touch #spec { bottom: 30%; } .touch #mutehud:not(.off) { display: none; }
@media (orientation: portrait) { #touch .rot { display: block; } }
@media (max-height: 540px), (max-width: 600px) {
  .touch .card { padding: 14px 0 26px; } .touch .logo { font-size: 38px; } .touch .logo span { font-size: 13px; margin-top: 2px; }
  .touch .tagline, .touch .md { display: none; } .touch .status { margin-top: 8px; } .touch #f { flex-direction: row; margin-top: 10px; flex-wrap: wrap; }
  .touch .rooms { min-height: 0; } .touch .panel { padding: 14px 16px; } .touch .panel h2 { margin-bottom: 8px; font-size: 17px; } .touch #pause .row { margin: 8px 0; }
  .touch .panel td, .touch .panel th { padding: 4px 6px; font-size: 12.5px; }
  .touch .podium > div { width: 100px; }
  .touch #tl { top: 8px; left: calc(var(--sl) + 8px); transform: scale(.6); transform-origin: 0 0; }
  .touch #top { top: 8px; transform: translateX(-50%) scale(.72); transform-origin: 50% 0; }
  .touch #center { font-size: 14px; letter-spacing: 1.5px; text-align: center; } .touch #center::before, .touch #center::after { width: 30px; }
  .touch #big { font-size: 44px; letter-spacing: 6px; top: 27%; } .touch #medal { font-size: 24px; letter-spacing: 5px; }
  .touch #lights { top: 17%; padding: 9px 14px; } .touch #lights i { width: 34px; height: 34px; } .touch #warn span { font-size: 15px; letter-spacing: 3px; }
  .touch #hint { bottom: 35%; } .touch #drift { bottom: 30%; } .touch #drift b { font-size: 24px; }
  .touch #tr { top: 62px; right: calc(var(--sr) + 8px); transform: scale(.5); transform-origin: 100% 0; }
  .touch #speedo { right: auto; left: 50%; bottom: calc(var(--sb) + 8px); transform: translateX(-50%) scale(.5); transform-origin: 50% 100%; }
  .touch #bl { left: 50%; bottom: 2px; transform: translateX(-50%); font-size: 9px; } .touch #bl #net { background: none; border: 0; font-size: 9px; padding: 0; }
  .touch #feed { top: 60px; right: calc(var(--sr) + 8px); transform: scale(.72); transform-origin: 100% 0; } .touch #tr #feed { transform: none; }
  .touch #hpbox { left: calc(50% - var(--b) * .75); min-width: 0; width: 190px; bottom: calc(var(--sb) + 8px); transform: translateX(-104%) scale(.56); transform-origin: 100% 100%; }
  .touch #ammobox { right: auto; left: calc(50% - var(--b) * .75); min-width: 0; width: 215px; bottom: calc(var(--sb) + 8px); transform: translateX(2%) scale(.56); transform-origin: 0 100%; }
  .touch #bombhud { left: 50%; bottom: 84px; transform: translateX(-50%) scale(.75); }
  .touch #lobbyban { top: 56px; transform: translateX(-50%) scale(.75); transform-origin: 50% 0; white-space: nowrap; }
  .touch #death .dcard { transform: translateX(-50%) scale(.72); transform-origin: 50% 0; top: 18%; }
  .touch #rbanner .rt { font-size: 22px; letter-spacing: 4px; }
}
@media (max-height: 540px) { .touch #srvinfo { display: none; } }
@media (max-height: 540px) and (min-width: 640px) { .touch .mcards { grid-template-columns: repeat(3, 1fr); gap: 8px; } .touch .mcard { padding: 10px; } .touch .mcard h3 { font-size: 14px; letter-spacing: 1px; } }
@media (orientation: portrait) and (max-width: 600px) {
  .touch .card { padding-top: 64px; }
  .touch #hpbox, .touch #ammobox { bottom: calc(var(--sb) + var(--b) * 4.1); } .touch #bombhud { bottom: calc(var(--sb) + var(--b) * 5.6); } .touch #speedo { bottom: calc(var(--sb) + var(--b) * 3.6); } .touch #bl { bottom: calc(var(--sb) + var(--b) * 3.4); }
  .touch #top { top: 58px; } #touch .rot { top: 26%; } #touch .tb.sd { --x: .2 !important; --y: 3.85 !important; } .touch #lobbyban { top: 150px; } .touch #hint { bottom: 48%; }
}`;
const root = document.documentElement;
root.classList.add('touch');
document.head.append(Object.assign(document.createElement('style'), { textContent: CSS }));
document.querySelector('meta[name=viewport]').content = 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover';

const div = (cls, text = '') => Object.assign(document.createElement('div'), { className: cls, textContent: text });
const drops = []; // lets go of everything when the page is hidden (a call or an app switch can swallow the touchend)
addEventListener('blur', () => { for (const f of drops) f(); });

// one finger per control: down(x, y), move(dx, dy, x, y), up()
function finger(el, down, move, up) {
  let id = null, x = 0, y = 0;
  const end = () => { if (id === null) return; id = null; if (up) up(); };
  el.addEventListener('touchstart', e => e.preventDefault(), { passive: false }); // no emulated mouse events, no zoom or scroll
  el.addEventListener('pointerdown', e => {
    if (id !== null) return;
    id = e.pointerId; x = e.clientX; y = e.clientY;
    try { el.setPointerCapture(id); } catch { }
    if (down) down(x, y);
  });
  el.addEventListener('pointermove', e => { if (e.pointerId !== id) return; const dx = e.clientX - x, dy = e.clientY - y; x += dx; y += dy; if (move) move(dx, dy, x, y); });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, e => { if (e.pointerId === id) end(); });
  drops.push(end);
}
// x / y / s: distance from the bottom right corner and size, in button units
function button(box, text, x, y, s, cls, down, up, move) {
  const b = div('tb ' + (cls || ''), text); b.style.cssText = `--x:${x};--y:${y};--s:${s || 1}`;
  finger(b, () => { b.classList.add('on'); down && down(); }, move, () => { b.classList.remove('on'); up && up(); });
  box.append(b); return b;
}
// the stick appears under the thumb anywhere in the left zone; out(x, y) is -1..1 on each axis
function stick(box, steer, out, tap) {
  const zone = div('zone'), base = div('base' + (steer ? ' steer' : '')), knob = div('knob'); base.append(knob); box.append(zone, base);
  let ox = 0, oy = 0, r = 50;
  finger(zone, (x, y) => {
    r = base.offsetWidth / 2 * (steer ? .7 : .8); ox = x; oy = y; if (tap) tap();
    base.style.left = x - base.offsetWidth / 2 + 'px'; base.style.bottom = 'auto'; base.style.top = y - base.offsetHeight / 2 + 'px';
  }, (dx, dy, x, y) => {
    let vx = (x - ox) / r, vy = steer ? 0 : (y - oy) / r; const l = Math.hypot(vx, vy); if (l > 1) { vx /= l; vy /= l; }
    knob.style.transform = `translate(${vx * r}px, ${vy * r}px)`; out(vx, vy);
  }, () => { base.style.left = base.style.top = base.style.bottom = knob.style.transform = ''; out(0, 0); });
}
function setup(hint) {
  const box = div(''); box.id = 'touch'; document.getElementById('hud').prepend(box);
  box.append(div('look'), div('rot', 'Rotate your phone for a wider view'));
  const k = document.querySelector('.keys'); if (k) k.innerHTML = hint.map(([a, b]) => `<span><kbd>${a}</kbd></span><span>${b}</span>`).join('');
  return box;
}
// must be called from a tap; iPhones have no page fullscreen and simply stay as they are
export function full() {
  if (document.fullscreenElement || !root.requestFullscreen) return;
  root.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation.lock('landscape')).catch(() => { });
}
export function race(a) {
  const box = setup([['◀ ▶', 'Slide your left thumb to steer'], ['GAS', 'Throttle'], ['BRAKE', 'Brake · hold when stopped to reverse'], ['DRIFT', 'Handbrake: start a drift'], ['RESET', 'Back to the track'], ['MENU', 'Settings, leave race']]);
  finger(box.firstChild, a.tap);
  stick(box, true, x => a.set('s', Math.abs(x) < .08 ? 0 : x), a.tap);
  button(box, 'GAS', .3, .5, 1.7, 'main', () => a.set('g', 1), () => a.set('g', 0));
  button(box, 'BRAKE', 2.25, .3, 1.25, '', () => a.set('b', 1), () => a.set('b', 0));
  button(box, 'DRIFT', 2, 1.75, 1.15, '', () => a.set('h', 1), () => a.set('h', 0));
  button(box, 'MENU', 0, 0, 1, 'top', null, a.menu); button(box, 'CAM', 1, 0, 1, 'top', a.cam); button(box, 'RESET', 2, 0, 1, 'top', a.reset);
}
export function fps(a) {
  const box = setup([['Left thumb', 'Move · push all the way up to sprint'], ['Right thumb', 'Drag to look (also while holding FIRE)'], ['AIM', 'Aim or scope · throws the knife'], ['DUCK', 'Crouch · slide while sprinting'], ['JUMP', 'Jump, climb onto cover'], ['Ammo box', 'Tap it to choose a weapon'], ['USE', 'Hold to plant / defuse the bomb']]);
  const look = (dx, dy) => a.look(dx, dy), key = (c, f) => [() => a.key(c, true), () => a.key(c, false), f];
  finger(box.firstChild, () => { root.classList.remove('wopen'); a.tap(); }, look);
  stick(box, false, (x, y) => { const on = Math.hypot(x, y) > .18; a.move(on ? x : 0, on ? -y : 0, y < -.8); });
  button(box, 'FIRE', 1.4, .75, 1.6, 'main', () => a.fire(true), () => a.fire(false), look);
  button(box, 'JUMP', .2, .3, 1.05, '', ...key('Space', look));
  button(box, 'AIM', .2, 1.5, 1.05, '', a.aim, null, look);
  button(box, 'DUCK', 3.2, .25, 1, '', a.duck, null, look);
  button(box, 'RELOAD', 3.2, 1.4, 1, 'gun', a.reload, null, look);
  button(box, 'FRAG', .2, 2.7, 1, 'gun', () => a.nade(0), null, look);
  button(box, 'FLASH', 1.35, 2.7, 1, 'gun', () => a.nade(1), null, look);
  button(box, 'SWAP', 2.5, 2.55, 1, 'gun', a.last, null, look);
  button(box, 'USE', 4.35, 1.75, 1.05, 'sd main', ...key('KeyE', look));
  button(box, 'MENU', 0, 0, 1, 'top', null, a.menu); button(box, 'SCORE', 1, 0, 1, 'top', () => a.board(true), () => a.board(false));
  finger(document.getElementById('ammobox'), () => root.classList.toggle('wopen'));
  const bar = document.getElementById('wbar');
  bar.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  bar.addEventListener('pointerdown', e => { const i = [...bar.children].indexOf(e.target.closest('#wbar div')); if (i >= 0) { a.pick(i); root.classList.remove('wopen'); } });
}
export const mode = m => { root.dataset.mode = m; root.classList.remove('wopen'); };
