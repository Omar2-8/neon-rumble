// Weapon stats: authoritative on the server and sent to every client on join.
// rate = seconds between shots (between bursts for burst guns), spread = cone radius in radians.
const WEAPONS = [
  { id: 'pistol', name: 'Sidearm', dmg: 30, head: 2.0, rate: .26, mag: 12, reload: 1.1, spread: .008, pellets: 1, auto: false, range: 120, kick: .014 },
  { id: 'magnum', name: 'Magnum', dmg: 55, head: 2.0, rate: .55, mag: 6, reload: 2.2, spread: .004, pellets: 1, auto: false, range: 150, kick: .045 },
  { id: 'smg', name: 'Hornet SMG', dmg: 14, head: 1.5, rate: .075, mag: 32, reload: 1.7, spread: .03, pellets: 1, auto: true, range: 70, kick: .007 },
  { id: 'ar', name: 'Talon AR', dmg: 20, head: 1.6, rate: .1, mag: 30, reload: 2.0, spread: .016, pellets: 1, auto: true, range: 150, kick: .009 },
  { id: 'burst', name: 'Trident Burst', dmg: 24, head: 1.8, rate: .42, burst: 3, burstGap: .065, mag: 24, reload: 2.1, spread: .008, pellets: 1, auto: false, range: 150, kick: .008 },
  { id: 'lmg', name: 'Bulldog LMG', dmg: 17, head: 1.5, rate: .085, mag: 80, reload: 3.6, spread: .028, pellets: 1, auto: true, range: 120, kick: .008, move: .85 },
  { id: 'shotgun', name: 'Breacher', dmg: 12, head: 1.25, rate: .8, mag: 6, reload: 2.2, spread: .085, pellets: 9, auto: false, range: 35, kick: .035 },
  { id: 'rail', name: 'Rail Rifle', dmg: 90, head: 1.75, rate: 1.25, mag: 5, reload: 2.3, spread: 0, pellets: 1, auto: false, range: 200, zoom: true, kick: .045 },
  { id: 'rocket', name: 'Rocket Launcher', dmg: 110, radius: 4, rate: .9, mag: 2, reload: 2.6, pellets: 1, auto: false, range: 200, projectile: 'rocket', speed: 26, kick: .03, move: .9 },
  { id: 'gl', name: 'Grenade Launcher', dmg: 100, radius: 3.5, rate: .65, mag: 4, reload: 2.4, pellets: 1, auto: false, range: 200, projectile: 'grenade', speed: 19, fuse: 1.8, kick: .025 },
  // Melee: left click slashes (backstab = instant kill), right click throws a knife (3 charges, one regrows every 4 s).
  { id: 'knife', name: 'Combat Knife', key: 'V', melee: true, dmg: 55, head: 1, backstab: 200, rate: .42, mag: 1, reload: 0, pellets: 1, auto: true, range: 2.4, kick: 0, move: 1.12,
    throwDmg: 100, throwSpeed: 30, throws: 3, throwRegen: 4, hitR: .45 },
  // Host only (admin players): a slow, massive fireball. Huge blast, big knockback, never hurts the host.
  { id: 'fireball', name: 'Fireball', key: 'F', hostOnly: true, dmg: 260, radius: 9, rate: 1.0, mag: 1, reload: 2.2, pellets: 1, auto: false, range: 250, projectile: 'fireball', speed: 20, kick: .07, self: 0, knock: 26, hitR: 1.2 },
];
const WI = Object.fromEntries(WEAPONS.map((w, i) => [w.id, i]));
module.exports = { WEAPONS, WI };
