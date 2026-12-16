// Weapon stats: authoritative on the server and sent to every client on join.
// rate = seconds between shots (between bursts for burst guns), spread = cone radius in radians.
const WEAPONS = [
  { id: 'pistol', name: 'Glock 17', dmg: 30, head: 2.0, rate: .26, mag: 12, reload: 1.1, spread: .008, pellets: 1, auto: false, range: 120, kick: .014 },
  { id: 'magnum', name: 'Colt Python', dmg: 55, head: 2.0, rate: .55, mag: 6, reload: 2.2, spread: .004, pellets: 1, auto: false, range: 150, kick: .045 },
  { id: 'smg', name: 'MP5', dmg: 14, head: 1.5, rate: .075, mag: 32, reload: 1.7, spread: .03, pellets: 1, auto: true, range: 70, kick: .007 },
  { id: 'ar', name: 'M4A1', dmg: 20, head: 1.6, rate: .1, mag: 30, reload: 2.0, spread: .016, pellets: 1, auto: true, range: 150, kick: .009 },
  { id: 'burst', name: 'FN SCAR', dmg: 24, head: 1.8, rate: .42, burst: 3, burstGap: .065, mag: 24, reload: 2.1, spread: .008, pellets: 1, auto: false, range: 150, kick: .008 },
  { id: 'lmg', name: 'M249', dmg: 17, head: 1.5, rate: .085, mag: 80, reload: 3.6, spread: .028, pellets: 1, auto: true, range: 120, kick: .008, move: .85 },
  { id: 'shotgun', name: 'Remington 870', dmg: 12, head: 1.25, rate: .8, mag: 6, reload: 2.2, spread: .085, pellets: 9, auto: false, range: 35, kick: .035 },
  { id: 'rail', name: 'Barrett M82', dmg: 90, head: 1.75, rate: 1.25, mag: 5, reload: 2.3, spread: 0, pellets: 1, auto: false, range: 200, zoom: true, kick: .045 },
  // Melee: left click slashes (backstab = instant kill), right click throws a knife (3 charges, one regrows every 4 s).
  { id: 'knife', name: 'KA-BAR', key: 'V', melee: true, dmg: 55, head: 1, backstab: 200, rate: .42, mag: 1, reload: 0, pellets: 1, auto: true, range: 2.4, kick: 0, move: 1.12,
    throwDmg: 100, throwSpeed: 30, throws: 3, throwRegen: 4, hitR: .45 },
  // Host only (admin players): a slow, massive fireball. Huge blast, big knockback, never hurts the host.
  { id: 'fireball', name: 'Fireball', key: 'F', hostOnly: true, dmg: 260, radius: 9, rate: 1.0, mag: 1, reload: 2.2, pellets: 1, auto: false, range: 250, projectile: 'fireball', speed: 20, kick: .07, self: 0, knock: 26, hitR: 1.2 },
  // Throwable equipment (never a switchable gun: G / T throw it). Per-life counts, refilled on spawn. Server-authoritative fuse, bounce and damage.
  { id: 'frag', name: 'M67 Frag', key: 'G', equip: true, dmg: 150, radius: 5, rate: .9, mag: 1, reload: 0, pellets: 1, auto: false, range: 200, projectile: 'frag', speed: 15, lob: 2.5, fuse: 2.6, count: 2, self: .5, kick: 0 },
  { id: 'flash', name: 'M84 Flashbang', key: 'T', equip: true, radius: 16, rate: .9, mag: 1, reload: 0, pellets: 1, auto: false, range: 200, projectile: 'flash', speed: 15, lob: 2.5, fuse: 1.6, count: 1, kick: 0 },
];
const WI = Object.fromEntries(WEAPONS.map((w, i) => [w.id, i]));
module.exports = { WEAPONS, WI };
