// Map definitions for the shooter. All names and layouts are original.
// box: x,z = centre, w = size along x, d = size along z, h = height, y = base (default 0), t = type, c = colour
// spawns: FFA spawn points [x,z]; packs: health packs [x,z];
// teamSpawns: [attacker-side points, defender-side points] for Search & Destroy; sites: bomb sites {n:'A'|'B', x, z, r}.
// Roofs, lintels and awnings over walkable ground start at y >= 3.1 so a jumping player's head (1.8 m + 1.19 m jump) never enters them.

const CW = 6.1, CD = 2.45, CH = 2.6; // shipping-container footprint and height

// Copies a list under rotational symmetry: 'rot4' = 90° steps (square maps), 'rot2' = 180°.
function sym(list, kind, W, D) {
  const out = [], n = kind === 'rot4' ? 4 : 2;
  for (let q = 0; q < n; q++) for (const b of list) {
    let { x, z, w, d } = b;
    for (let i = 0; i < q; i++) {
      if (kind === 'rot4') { [x, z] = [W - z, x]; [w, d] = [d, w]; } else { x = W - x; z = D - z; }
    }
    out.push({ ...b, x, z, w, d, y: b.y || 0 });
  }
  return out;
}
const symPts = (pts, kind, W, D) => sym(pts.map(([x, z]) => ({ x, z, w: 0, d: 0 })), kind, W, D).map(p => [p.x, p.z]);
function perimeter(W, D, h, t, c) {
  return [[W / 2, .3, W, .6], [W / 2, D - .3, W, .6], [.3, D / 2, .6, D], [W - .3, D / 2, .6, D]].map(([x, z, w, d]) => ({ x, z, w, d, h, y: 0, t, c }));
}
// Box from corner coordinates: x0..x1 along x, z0..z1 along z, height h, base y, optional colour c.
function box(x0, z0, x1, z1, h, t, c, y) {
  const b = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0, h, y: y || 0, t };
  if (c) b.c = c;
  return b;
}
function finish(m) {
  for (const b of m.boxes) for (const k of ['x', 'z', 'w', 'd', 'h', 'y']) b[k] = Math.round((b[k] || 0) * 1000) / 1000;
  return m;
}

// ---------------------------------------------------------------- 1. Container Yard (dusk)
function yard() {
  const W = 40, D = 40;
  const q = [
    { x: 7, z: 4.5, w: CW, d: CD, h: CH, t: 'container', c: '#a8402e' },
    { x: 3.35, z: 4.5, w: 1.2, d: 1.2, h: 1.2, t: 'crate' },
    { x: 14, z: 8, w: CD, d: CW, h: CH, t: 'container', c: '#2d5f9e' },
    { x: 14, z: 8, w: CD, d: CW, h: CH, y: CH, t: 'container', c: '#c9782c' },
    { x: 5, z: 11, w: 1.2, d: 1.2, h: 1.2, t: 'crate' },
    { x: 6.2, z: 11, w: 1.2, d: 1.2, h: 1.2, t: 'crate' },
    { x: 5, z: 11, w: 1.2, d: 1.2, h: 1.2, y: 1.2, t: 'crate' },
    { x: 10, z: 15, w: 3, d: .6, h: 1.0, t: 'barrier' },
    { x: 17.5, z: 15.5, w: CW, d: CD, h: CH, t: 'container', c: '#3d7d4c' },
    { x: 11, z: 1.6, w: .8, d: .8, h: 1.1, t: 'barrel', c: '#2a63b8' },
    { x: 11.9, z: 1.6, w: .8, d: .8, h: 1.1, t: 'barrel', c: '#b83a2a' },
    { x: 1.6, z: 9.5, w: .8, d: .8, h: 1.1, t: 'barrel', c: '#d1a52c' },
  ];
  return finish({
    id: 'yard', name: 'Container Yard', w: W, d: D,
    theme: {
      sky: ['#0e1734', '#e9895a', '#2b2630'], fog: ['#6b5f6e', 35, 120], sun: ['#ffcfa0', 2.6, [38, 38, 10]],
      hemi: ['#aac0ff', '#6a5640', 2.0], amb: .55, ground: 'concrete', exposure: 1.05,
      lamps: [[1.2, 1.2], [38.8, 1.2], [1.2, 38.8], [38.8, 38.8]], paint: true,
    },
    boxes: [...sym(q, 'rot4', W, D),
      { x: 20, z: 20, w: 2.4, d: 2.4, h: 1.2, t: 'crate' }, { x: 20, z: 20, w: 1.2, d: 1.2, h: 1.2, y: 1.2, t: 'crate' },
      ...perimeter(W, D, 5, 'wall')],
    spawns: symPts([[1.9, 1.9], [1.9, 15], [9, 18.2], [10, 8.5]], 'rot4', W, D),
    packs: symPts([[9.6, 11.6]], 'rot4', W, D),
    teamSpawns: [
      [[14, 38.2], [16.5, 38.2], [19, 38.2], [21.5, 38.2], [24, 38.2], [26.5, 38.2], [15.5, 36], [18, 36], [22, 36], [24.5, 36]],
      [[13.5, 1.8], [16, 1.8], [18.5, 1.8], [21, 1.8], [23.5, 1.8], [26, 1.8], [15.5, 4], [18, 4], [22, 4], [24.5, 4]],
    ],
    sites: [{ n: 'A', x: 32, z: 10, r: 4 }, { n: 'B', x: 7, z: 12, r: 4 }],
  });
}

// ---------------------------------------------------------------- 2. Night Warehouse
// A roofless warehouse in the middle (doors on every side, two mezzanines with stairs), truck yard around it.
function warehouse() {
  const W = 48, D = 32;
  const half = [
    // warehouse shell: north wall with a door at x 22-26, west wall with a door at z 14-18
    { x: 18, z: 8.2, w: 8, d: .4, h: 6, t: 'concrete', c: '#9a958c' },
    { x: 30, z: 8.2, w: 8, d: .4, h: 6, t: 'concrete', c: '#9a958c' },
    { x: 14.2, z: 11.2, w: .4, d: 5.6, h: 6, t: 'concrete', c: '#9a958c' },
    { x: 14.2, z: 20.8, w: .4, d: 5.6, h: 6, t: 'concrete', c: '#9a958c' },
    // mezzanine along the north wall + railing + stairs up from the west
    { x: 26, z: 9.7, w: 12, d: 2.6, h: .3, y: 2.7, t: 'metal', c: '#59606b' },
    { x: 26, z: 10.95, w: 12, d: .1, h: 1.0, y: 3.0, t: 'metal', c: '#d0a020' },
    ...[.5, 1, 1.5, 2, 2.5].map((h, i) => ({ x: 15.5 + i, z: 9.4, w: 1, d: 2, h, t: 'metal', c: '#59606b' })),
    // inside: shelving rack + crate cover
    { x: 20, z: 16, w: 1.2, d: 5, h: 3.2, t: 'metal', c: '#3c6fb0' },
    { x: 17, z: 13.2, w: 1.2, d: 1.2, h: 1.2, t: 'crate' },
    { x: 18.2, z: 13.2, w: 1.2, d: 1.2, h: 1.2, t: 'crate' },
    // north yard: truck (trailer on axles you can shoot under) + cab, container, crates
    { x: 18, z: 3.5, w: 9, d: 2.6, h: 2.8, y: .9, t: 'metal', c: '#d8d8d4' },
    { x: 15, z: 3.5, w: 1, d: 2.4, h: .9, t: 'metal', c: '#222' },
    { x: 21, z: 3.5, w: 1, d: 2.4, h: .9, t: 'metal', c: '#222' },
    { x: 24.5, z: 3.5, w: 2.6, d: 2.6, h: 2.8, t: 'metal', c: '#b03a2e' },
    { x: 6, z: 3.2, w: CW, d: CD, h: CH, t: 'container', c: '#a8402e' },
    { x: 10.5, z: 6.5, w: 1.2, d: 1.2, h: 1.2, t: 'crate' },
    { x: 11.7, z: 6.5, w: 1.2, d: 1.2, h: 1.2, t: 'crate' },
    // west yard: tall stacked container, a climbable one, forklift, barrels
    { x: 4.5, z: 14, w: CD, d: CW, h: CH, t: 'container', c: '#2d5f9e' },
    { x: 4.5, z: 14, w: CD, d: CW, h: CH, y: CH, t: 'container', c: '#c9782c' },
    { x: 9.5, z: 21, w: CW, d: CD, h: CH, t: 'container', c: '#3d7d4c' },
    { x: 5.85, z: 21, w: 1.2, d: 1.2, h: 1.2, t: 'crate' },
    { x: 10, z: 14.5, w: 1.4, d: 2.4, h: 1.6, t: 'metal', c: '#e0a020' },
    { x: 10, z: 13.1, w: 1.2, d: .2, h: 2.6, t: 'metal', c: '#333' },
    { x: 12, z: 10, w: .8, d: .8, h: 1.1, t: 'barrel', c: '#2a63b8' },
    { x: 12.9, z: 10.3, w: .8, d: .8, h: 1.1, t: 'barrel', c: '#2a63b8' },
  ];
  return finish({
    id: 'warehouse', name: 'Night Warehouse', w: W, d: D,
    theme: {
      sky: ['#03050c', '#1c2645', '#0a0a10'], fog: ['#121a2c', 22, 75], sun: ['#9db4ff', 1.5, [14, 42, -12]],
      hemi: ['#6c84c4', '#3a3020', 1.6], amb: .45, ground: 'asphalt', exposure: 1.25, lampLight: '#ffb060',
      lamps: [[1.2, 1.2], [46.8, 1.2], [1.2, 30.8], [46.8, 30.8], [24, 1.2], [24, 30.8]], paint: false,
    },
    boxes: [...sym(half, 'rot2', W, D),
      { x: 24, z: 16, w: 2, d: 2, h: 1.2, t: 'crate' },
      // site A cover (S&D)
      box(37.6, 6.2, 38.8, 7.4, 1.2, 'crate'), box(37.6, 6.2, 38.8, 7.4, 1.2, 'crate', null, 1.2), box(38.8, 6.2, 40, 7.4, 1.2, 'crate'),
      box(31, 2.4, 34, 3, 1.0, 'barrier'),
      ...perimeter(W, D, 5, 'wall')],
    spawns: symPts([[2, 2], [2, 30], [12, 12], [24, 12.5], [30, 5.5], [8, 27]], 'rot2', W, D),
    packs: symPts([[24, 9.7], [2, 16]], 'rot2', W, D),
    teamSpawns: [
      [[1.8, 9], [1.8, 11.5], [1.8, 14], [1.8, 18], [1.8, 20.5], [1.8, 23], [3.6, 10], [3.6, 22]],
      [[46.2, 9], [46.2, 11.5], [46.2, 14], [46.2, 18], [46.2, 20.5], [46.2, 23], [44.4, 10], [44.4, 22]],
    ],
    sites: [{ n: 'A', x: 35, z: 5, r: 4 }, { n: 'B', x: 35, z: 27, r: 4 }],
  });
}

// ---------------------------------------------------------------- 3. Snow Outpost
// Four walk-in bunkers (climb crates to the roofs), sandbag lines, pines, and a central watchtower with 4 stairs.
function outpost() {
  const W = 44, D = 44;
  const st = [.55, 1.1, 1.65, 2.2, 2.75];
  const q = [
    // bunker (door faces the centre side) + roof
    { x: 7, z: 4.25, w: 6, d: .5, h: 2.6, t: 'concrete', c: '#a7a59f' },
    { x: 7, z: 8.75, w: 6, d: .5, h: 2.6, t: 'concrete', c: '#a7a59f' },
    { x: 4.25, z: 6.5, w: .5, d: 4, h: 2.6, t: 'concrete', c: '#a7a59f' },
    { x: 9.75, z: 5, w: .5, d: 1, h: 2.6, t: 'concrete', c: '#a7a59f' },
    { x: 9.75, z: 8, w: .5, d: 1, h: 2.6, t: 'concrete', c: '#a7a59f' },
    { x: 7, z: 6.5, w: 6, d: 5, h: .4, y: 2.6, t: 'concrete', c: '#d9dde2' },
    { x: 3.4, z: 5.0, w: 1.2, d: 1.2, h: 2.0, t: 'crate' },
    { x: 3.4, z: 6.2, w: 1.2, d: 1.2, h: 1.0, t: 'crate' },
    // sandbags, barrier, fuel tank, pines
    { x: 14, z: 6, w: 4, d: .8, h: 1.1, t: 'sandbag' },
    { x: 6, z: 15, w: .8, d: 4, h: 1.1, t: 'sandbag' },
    { x: 10, z: 18, w: 3, d: .6, h: 1.0, t: 'barrier' },
    { x: 15, z: 2.5, w: 1.6, d: 1.6, h: 2.2, t: 'barrel', c: '#5b6b45' },
    { x: 2.5, z: 13, w: .5, d: .5, h: 6, t: 'tree' },
    { x: 12, z: 2.2, w: .5, d: .5, h: 6, t: 'tree' },
    { x: 16, z: 12, w: .5, d: .5, h: 6, t: 'tree' },
    // watchtower: one leg, one stair run and one sandbag corner per quadrant (rotated into all four)
    { x: 20.15, z: 20.15, w: .3, d: .3, h: 3.0, t: 'wood' },
    ...st.map((h, i) => ({ x: 16.4 + i * .8, z: 22, w: .8, d: 1.4, h, t: 'wood' })),
    { x: 20.5, z: 20.5, w: 1.0, d: 1.0, h: .8, y: 3.3, t: 'sandbag' },
  ];
  return finish({
    id: 'outpost', name: 'Snow Outpost', w: W, d: D,
    theme: {
      sky: ['#7e98bb', '#e4eaf1', '#cfd6de'], fog: ['#d6dde6', 18, 80], sun: ['#fff1de', 2.0, [-10, 45, 34]],
      hemi: ['#e1e9ff', '#8d939c', 1.3], amb: .45, ground: 'snow', exposure: .9, bloom: 2.2, lamps: [], paint: false,
    },
    boxes: [...sym(q, 'rot4', W, D),
      { x: 22, z: 22, w: 4, d: 4, h: .3, y: 3.0, t: 'wood' },
      ...perimeter(W, D, 4, 'concrete', '#8f8a82')],
    spawns: symPts([[2, 2], [7, 6.5], [13, 9], [2, 19]], 'rot4', W, D),
    packs: symPts([[12, 12]], 'rot4', W, D),
    teamSpawns: [
      [[17, 42], [19.5, 42], [22, 42], [24.5, 42], [27, 42], [18.25, 39.8], [20.75, 39.8], [23.25, 39.8], [25.75, 39.8]],
      [[17, 2], [19.5, 2], [22, 2], [24.5, 2], [27, 2], [18.25, 4.2], [20.75, 4.2], [23.25, 4.2], [25.75, 4.2]],
    ],
    sites: [{ n: 'A', x: 37, z: 11, r: 4 }, { n: 'B', x: 7, z: 11, r: 4 }],
  });
}

// ---------------------------------------------------------------- 4. Sandstone (desert bomb-defusal town)
// North = defender (CT) side, south = attacker side. Site A sits in the east plaza, site B in the west plaza.
// Attacker routes: Long (east lane through the long doors), Short (mid -> stairs -> raised platform above A),
// Mid (long street with doors at the CT end and a connector to B) and Tunnels (roofed west passage to B,
// lower tunnel to mid). Not symmetric; all layout is original.
function sandstone() {
  const W = 80, D = 88, S = 'sandstone', P = 'plaster', AW = 'awning', WD = 'wood', CR = 'crate', H = 3.1; // H: base of arches and roofs (above jump height)
  const cream = '#e8d9bc', ochre = '#d6b98e', sand = '#e3cfa9', rose = '#dcb9a0', pale = '#efe4cc';
  const shutter = (x0, z0, x1, z1) => box(x0, z0, x1, z1, 1.3, WD, null, 3.4); // thin wooden window shutters on walls
  const b = [
    // ---- defender side: CT spawn (x 32-48, z 0-9) between houses
    box(18, 6, 26, 22, 5, P, cream), box(26, 6, 32, 22, 5.5, P, sand), box(32, 9, 37, 22, 6, S),
    box(43, 9, 48, 22, 6.5, S), box(48, 8, 54, 22, 4.5, P, ochre), box(54, 8, 62, 24, 5, S), box(43, 22, 56, 34, 5, P, pale),
    box(46.4, 1, 47.6, 2.2, 1.2, CR),
    // CT -> B archway and CT -> A archway
    box(24.6, .6, 25.4, 1.4, 5, S), box(24.6, 4.6, 25.4, 6, 5, S), box(24.6, 1.4, 25.4, 4.6, 1.9, S, null, H),
    box(58.6, .6, 59.4, 1.8, 5, S), box(58.6, 6.2, 59.4, 8, 5, S), box(58.6, 1.8, 59.4, 6.2, 1.9, S, null, H),
    // mid doors: two wooden leaves with a 1.6 m gap, stone lintel above
    box(37, 14.4, 39.2, 15, H, WD), box(40.8, 14.4, 43, 15, H, WD), box(37, 14.2, 43, 15.2, 2.4, S, null, H),
    // ---- mid -> B connector (x 18-37, z 22-26) and its archway into B
    box(18, 22, 19, 22.7, H, S), box(18, 25.3, 19, 26, H, S), box(18, 22, 19, 26, 1.9, S, null, H),
    box(29, 24.6, 30.2, 25.8, 1.2, CR),
    // ---- blocks between B, the tunnels and mid
    box(18, 26, 37, 34, 6, S), box(18, 34, 28, 58, 5, P, ochre), box(28, 34, 37, 58, 5.5, S),
    box(9.5, 34, 18, 46, 4.5, P, sand), box(9.5, 46, 18, 58, 6, S), box(.6, 34, 4, 58, 4, S),
    // upper tunnel (x 4-9.5): roof slabs with a light slot and a beam
    box(3.6, 36, 9.9, 45, .6, S, null, H), box(3.6, 46, 9.9, 58, .6, S, null, H), box(3.6, 45.3, 9.9, 45.7, .3, WD, null, H + .3),
    box(4, 41, 5.2, 42.2, 1.2, CR), box(8.3, 52, 9.5, 53.2, 1.2, CR),
    // tunnel hall (north half covered) and the lower tunnel to mid
    box(.6, 58, 16, 62, .6, S, null, H), box(7.6, 59.6, 8.4, 60.4, H, S),
    box(16, 57.6, 37, 62.4, .6, S, null, H), box(26, 58, 27.2, 59.2, 1.2, CR),
    box(16, 62, 37, 66, 4.5, P, rose), box(26, 66, 35, 74, 5, S), box(35, 66, 37, 70, 5, S),
    // ---- attacker side: outside tunnels (x 0-26, z 66-88), archway to T spawn
    box(25.6, 74, 26.4, 78, 5, S), box(25.6, 82, 26.4, 87.4, 5, S), box(25.6, 78, 26.4, 82, 1.9, S, null, H),
    box(17, 70, 18.2, 71.2, 1.2, CR), box(18.2, 70, 19.4, 71.2, 1.2, CR), box(17, 70, 18.2, 71.2, 1.2, CR, null, 1.2),
    box(9, 74, 11, 76, .9, S), box(3, 78, 5, 81, 1.1, WD), box(12, 68.5, 15, 69.3, 1.0, 'sandbag'), box(14, 79, 15, 83, 1.1, S),
    // T spawn (x 26-54, z 74-88)
    box(30, 75, 31.2, 76.2, 1.2, CR), box(48, 75.5, 49.2, 76.7, 1.2, CR),
    box(36, 85.6, 42, 87.4, .12, AW, '#b5452f', 3.3),
    // ---- mid street (x 37-43), top mid, east blocks
    box(43, 66, 47, 70, 5, S), box(47, 66, 54, 72, 4.5, P, sand), box(53.6, 72, 54.4, 76, 1.9, S, null, H),
    box(43, 38, 56, 52, 6, S), box(43, 52, 56, 66, 5, P, pale),
    box(56, 38, 70, 50, 5.5, S), box(56, 50, 70, 66, 4.5, P, ochre),
    box(54, 76, 66, 87.4, 5.5, S), box(66, 76, 79.4, 87.4, 4.5, P, rose),
    box(39.4, 63, 40.6, 64.2, 1.2, CR), box(39.4, 63, 40.6, 64.2, 1.2, CR, null, 1.2), box(40.6, 63, 41.8, 64.2, 1.2, CR), // top-mid boxes block the spawn-to-spawn line
    box(39, 50, 41.8, 50.8, 1.1, S),
    box(37, 40, 38.2, 41.2, 1.2, CR), box(41.8, 28, 43, 29.2, 1.2, CR),
    box(37, 44, 38.2, 48, .12, AW, '#2f6f8f', 3.3),
    shutter(36.9, 30, 37, 31.2), shutter(36.9, 52, 37, 53.2), shutter(43, 56, 43.1, 57.2), shutter(43, 30.5, 43.1, 31.7),
    // ---- short: corridor (x 43-56, z 34-38), stairs, raised platform above A, parapet, steps down into A
    box(46, 36.8, 47.2, 38, 1.2, CR),
    box(53, 34, 54.5, 38, .4, S), box(54.5, 34, 56, 38, .8, S), box(56, 24, 62, 38, 1.2, S),
    box(62, 24, 63.4, 27, .8, S), box(63.4, 24, 64.8, 27, .4, S), box(61.6, 29, 62, 32, 1.0, S, null, 1.2),
    box(62, 32, 70, 38, 4, P, cream),
    // ---- A plaza (x 62-80, z 0-32)
    box(74, .6, 79.4, 7, 1.2, S), box(71.6, 2.5, 72.8, 5, .4, S), box(72.8, 2.5, 74, 5, .8, S),
    box(68, 19, 69.2, 20.2, 1.2, CR), box(68, 20.2, 69.2, 21.4, 1.2, CR), box(68, 19, 69.2, 20.2, 1.2, CR, null, 1.2),
    box(73, 26, 77, 26.8, 1.1, S), box(76, 15, 77, 18, 1.0, 'sandbag'), box(64, 3, 66.4, 8, 1.8, 'metal', '#7a6248'),
    box(77.6, 28, 78.8, 29.2, 1.2, CR), box(77.6, 29.2, 78.8, 30.4, 1.2, CR),
    box(75.4, 9, 79.4, 13.5, 3.5, P, sand), box(66, 9.5, 67.2, 10.7, 1.2, CR), box(67.2, 9.5, 68.4, 10.7, 1.2, CR),
    box(62, 12, 63.2, 17, .12, AW, '#d6a23a', 3.3), shutter(62, 19, 62.1, 20.2),
    // ---- long lane (x 70-80, z 32-66): doors at the south end, cover
    box(70, 66, 73.4, 67.2, 5, S), box(75.4, 66, 79.4, 67.2, 5, S), box(73.4, 66, 75.4, 67.2, 1.9, S, null, H),
    box(73.4, 65, 73.55, 66, 2.9, WD), box(75.25, 65, 75.4, 66, 2.9, WD),
    box(70, 44, 71.2, 45.2, 1.2, CR), box(74, 38, 78, 38.8, 1.0, 'sandbag'), box(78.2, 50, 79, 50.8, 1.1, 'barrel', '#6b4a2a'),
    box(76, 55, 79.4, 61, 4, S), // long corner: the lane jogs before the doors
    box(70, 52, 71.2, 58, .12, AW, '#b5452f', 3.4),
    // outside long (x 54-80, z 66-76)
    box(60, 69, 61.2, 70.2, 1.2, CR), box(66, 73, 69, 73.8, 1.0, 'sandbag'), box(76, 69, 78, 72, 1.1, WD),
    // ---- B plaza (x 0-18, z 0-34)
    box(.6, .6, 7, 7, 1.2, S), box(7, 1, 8.2, 3, .8, S), box(8.2, 1, 9.4, 3, .4, S),
    box(12, 21, 13.2, 22.2, 1.2, CR), box(12, 22.2, 13.2, 23.4, 1.2, CR), box(12, 21, 13.2, 22.2, 1.2, CR, null, 1.2),
    box(3, 26, 6.5, 26.8, 1.4, S), box(13, 10, 15, 14.5, 1.4, 'metal', '#5f6b5a'), box(9, 10, 11, 12, .9, S),
    box(4, 31, 7, 31.8, 1.0, 'sandbag'), box(12, 29, 13.2, 30.2, 1.2, CR),
    box(.6, 11, 4.5, 17, 4, P, rose), box(4.5, 13.5, 5.7, 14.7, 1.2, CR), box(14, 2.4, 15.2, 3.6, 1.2, CR),
    box(16.8, 10, 18, 15, .12, AW, '#6b8f3a', 3.3), shutter(17.9, 17, 18, 18.2),
    ...perimeter(W, D, 6, S),
  ];
  return finish({
    id: 'sandstone', name: 'Sandstone', w: W, d: D,
    theme: {
      sky: ['#5f93cc', '#f2e2c2', '#d9c29c'], fog: ['#e4d2b0', 50, 170], sun: ['#fff0d2', 3.0, [20, 70, 14]],
      hemi: ['#d3e2ff', '#b58c5c', 1.8], amb: .55, ground: 'sand', exposure: 1.0, lamps: [], paint: false,
    },
    boxes: b,
    spawns: [[4, 30], [16, 4], [28, 3], [40, 12], [12, 70], [3, 85], [20, 85], [40, 53], [50, 36], [67, 28], [78.4, 18], [75, 48], [77, 74], [58, 73], [40, 82], [68, 4], [8, 64], [30, 60]],
    packs: [[12, 6], [40, 56], [75, 42], [8, 71], [66, 14]],
    teamSpawns: [
      [[31, 80], [34, 80], [37, 80], [40, 80], [43, 80], [46, 80], [32.5, 83.5], [35.5, 83.5], [38.5, 83.5], [41.5, 83.5], [44.5, 83.5]],
      [[35, 3], [38, 3], [41, 3], [44, 3], [36.5, 6], [39.5, 6], [42.5, 6], [45.5, 6]],
    ],
    sites: [{ n: 'A', x: 71, z: 21, r: 4.5 }, { n: 'B', x: 9, z: 23, r: 4.5 }],
  });
}

// ---------------------------------------------------------------- 5. Monsoon Quay (rainy harbour market at night)
// North: a cargo ship moored along the quay (walkable deck reached by two gangways), a gantry crane and the
// harbour office with a loading platform. Middle: the covered fish hall, the lantern-lit market street and
// the tea-house passage. South: net yard, harbour road and the bus depot where attackers start.
// Defenders hold the quay; site A is on the west quay under the ship's bridge, site B is Lantern Square (east).
function quay() {
  const W = 76, D = 84, P = 'plaster', AW = 'awning', WD = 'wood', CR = 'crate', MT = 'metal', CN = 'concrete', H = 3.2;
  const hull = '#26303b', terra = '#c98a6b', mustard = '#d9b25a', teal = '#6f9ea6', mint = '#9fbf9a', pink = '#d99aa0', white = '#e6e2da', hallC = '#8e9a95', grey = '#7d8288';
  const steps = (x0, x1) => [1.8, 1.35, .9, .45].map((h, i) => box(x0, 9 + i, x1, 10 + i, h, MT, '#59606b')); // gangway: quay -> deck (2.2 m)
  const bollard = x => box(x - .25, 9.35, x + .25, 9.85, .5, MT, '#1d1f22');
  const b = [
    // ---- the ship: red boot-top + dark hull (deck at 2.2 m), bridge with funnel, deck cargo, two gangways
    box(4, .6, 60, 9, .9, MT, '#7a2a24'), box(4, .6, 60, 9, 1.3, MT, hull, .9),
    box(6, 1.6, 15, 8, 3.2, P, white, 2.2), box(7, 2.4, 14, 7.2, 2, P, white, 5.4), box(9, 3.6, 11.4, 6, 2.6, MT, '#b03a2e', 7.4),
    box(15, 2.5, 15.1, 7.1, .8, MT, '#16202b', 4.2),
    box(22, 1.4, 28.1, 3.85, 2.6, 'container', '#2d5f9e', 2.2), box(22, 1.4, 28.1, 3.85, 2.6, 'container', '#c9782c', 4.8),
    box(32, 4, 38.1, 6.45, 2.6, 'container', '#3d7d4c', 2.2), box(50, 1.4, 56.1, 3.85, 2.6, 'container', '#8a3b6b', 2.2),
    box(44, 6.5, 45.2, 7.7, 1.2, CR, null, 2.2), box(41, 2, 42.2, 3.2, 1.2, CR, null, 2.2), box(42.2, 2, 43.4, 3.2, 1.2, CR, null, 2.2),
    ...steps(18, 20.5), ...steps(46, 48.5),
    box(1, 1.2, 2.2, 2.4, 1.2, CR), box(1, 2.4, 2.2, 3.6, 1.2, CR),
    // ---- harbour office + loading platform (steps on its west side)
    box(60, .6, 75.4, 10, 5.5, P, teal), box(60, .6, 75.4, 10, .6, P, white, 5.5),
    box(62, 10, 75.4, 18, 1.2, CN, grey), box(59.6, 12, 60.8, 16, .4, CN, grey), box(60.8, 12, 62, 16, .8, CN, grey),
    box(68, 12, 69.2, 13.2, 1.2, CR, null, 1.2), box(69.2, 12, 70.4, 13.2, 1.2, CR, null, 1.2), box(72.5, 15, 73.7, 16.2, 1.2, CR, null, 1.2),
    // ---- quay: bollards, gantry crane over the defender spawn, containers, site A cover
    bollard(8), bollard(22), bollard(30), bollard(40), bollard(52),
    box(24, 10, 24.8, 10.8, 9, MT, '#d0a020'), box(24, 19.2, 24.8, 20, 9, MT, '#d0a020'), box(31.2, 10, 32, 10.8, 9, MT, '#d0a020'), box(31.2, 19.2, 32, 20, 9, MT, '#d0a020'),
    box(23.6, 9.6, 32.4, 20.4, 1, MT, '#d0a020', 9), box(27, 9.6, 29, 20.4, .6, MT, '#2a2a2a', 8.4),
    box(48, 15, 54.1, 17.45, 2.6, 'container', '#a8402e'), box(48, 15, 54.1, 17.45, 2.6, 'container', '#d6d6d0', 2.6),
    box(5.5, 12, 6.7, 13.2, 1.2, CR), box(5.5, 12, 6.7, 13.2, 1.2, CR, null, 1.2), box(6.7, 12, 7.9, 13.2, 1.2, CR),
    box(12, 18.6, 18.1, 21.05, 2.6, 'container', '#2d5f9e'), box(14, 11.5, 15.4, 13.9, 1.6, MT, '#e0a020'),
    box(2, 18, 2.8, 18.8, 1.1, 'barrel', '#2a63b8'), box(2.9, 18.4, 3.7, 19.2, 1.1, 'barrel', '#2a63b8'),
    box(19, 23, 20.2, 24.2, 1.2, CR), box(20.2, 23, 21.4, 24.2, .8, CR), box(42, 19.5, 43.2, 20.7, 1.2, CR),
    box(20.6, 12, 23.05, 18.1, 2.6, 'container', '#3d7d4c'), box(20.6, 12, 23.05, 18.1, 2.6, 'container', '#a8402e', 2.6),
    // ---- west alley (x 0-5) cover
    box(.6, 32, 1.8, 33.2, 1.2, CR), box(3.8, 44, 4.6, 44.8, 1.1, 'barrel', '#3f8f5a'), box(.6, 55, 1.8, 56.2, 1.2, CR), box(.6, 56.2, 1.8, 57.4, 1.2, CR),
    box(3.6, 64, 4.4, 64.8, 1.1, 'barrel', '#2a63b8'),
    // ---- fish hall (x 5-24, z 26-48): walls with four doors, metal roof, stalls inside
    box(5, 26, 12, 26.6, 4.4, P, hallC), box(16, 26, 24, 26.6, 4.4, P, hallC),
    box(5, 47.4, 9, 48, 4.4, P, hallC), box(13, 47.4, 24, 48, 4.4, P, hallC),
    box(5, 26.6, 5.6, 34, 4.4, P, hallC), box(5, 37, 5.6, 47.4, 4.4, P, hallC),
    box(23.4, 26.6, 24, 40.5, 4.4, P, hallC), box(23.4, 43.5, 24, 47.4, 4.4, P, hallC),
    box(4.6, 25.6, 24.4, 48.4, .4, MT, '#4a5560', 4.4),
    box(9, 30, 15, 31, 1.0, WD), box(9, 35.5, 15, 36.5, 1.0, WD), box(18, 30, 19, 38, 1.0, WD),
    box(8, 41, 13, 42, 1.0, MT, '#9aa4ad'), box(16, 44, 20, 45, 1.0, MT, '#9aa4ad'),
    box(14.2, 32.8, 14.8, 33.4, 4.4, MT, '#3a4048'), box(14.2, 39, 14.8, 39.6, 4.4, MT, '#3a4048'),
    // ---- central blocks, hall passage (z 40-44), lantern street (x 33-38) with stalls
    box(24, 22, 33, 40, 6.5, P, terra), box(24, 44, 33, 56, 5, P, mustard), box(24, 56, 33, 66, 4, CN, '#8d8a84'),
    box(28, 41, 29.2, 42.2, 1.2, CR),
    box(34.2, 23, 36.8, 24.4, 2.4, WD), box(34.2, 23, 36.8, 24.4, .12, AW, '#e0b13a', 2.4), // news kiosk: breaks the street's sightline to the quay
    box(33, 28, 34, 31, 1.0, WD), box(33, 27.5, 35, 31.5, .1, AW, '#c0392b', H),
    box(37, 46, 38, 49, 1.0, WD), box(36, 45.5, 38, 49.5, .1, AW, '#e0b13a', H),
    box(33, 54, 34.2, 55.2, 1.2, CR), box(36.8, 34, 38, 35.2, 1.2, CR), box(36.8, 61, 38, 62.2, 1.2, CR), box(36.8, 61, 38, 62.2, 1.2, CR, null, 1.2),
    box(33, 38, 34.2, 42, .1, AW, '#3f8f5a', H + .2), box(36.8, 56, 38, 60, .1, AW, '#c0392b', H),
    // ---- east blocks and the tea-house passage (z 36-40) with a door pair
    box(38, 22, 47, 36, 5.5, P, teal), box(47, 22, 56, 36, 4.5, P, white), box(38, 40, 50, 66, 6, P, mint), box(50, 40, 56, 44, 5, P, mint),
    box(47, 36, 47.6, 37.2, H, WD), box(47, 38.8, 47.6, 40, H, WD), box(47, 36, 47.6, 40, 1.3, P, white, H),
    box(41, 36.4, 42.2, 37.6, 1.2, CR), box(53, 38.8, 54.2, 40, 1.2, CR),
    // ---- Lantern Square (site B, x 56-76, z 22-44)
    box(56, 22.2, 63, 22.8, 1.1, CN, grey), box(69, 21, 75.4, 25, 4, P, pink),
    box(58, 26.5, 60.4, 28.9, 2.6, WD), box(58, 26.5, 60.4, 28.9, .15, AW, '#c0392b', 2.6),
    box(66.5, 30, 67.7, 31.2, 1.2, CR), box(66.5, 31.2, 67.7, 32.4, 1.2, CR), box(66.5, 30, 67.7, 31.2, 1.2, CR, null, 1.2),
    box(70, 35, 72.4, 41, 2.2, MT, '#c0c4c8'), box(70, 41, 72.4, 43, 2.6, MT, '#2c6fa8'),
    box(61, 39.5, 64, 41.5, .8, CN, '#8a8f96'),
    box(56, 31, 57, 35, 1.0, WD), box(56, 30.5, 58, 35.5, .1, AW, '#2c6fa8', H),
    box(74.2, 27, 75.4, 28.2, 1.2, CR),
    // ---- south-east block, B alley (x 68-76, z 44-66)
    box(56, 44, 68, 54, 5.5, P, white), box(56, 54, 68, 66, 4.5, CN, '#8d8a84'),
    box(68, 50, 69.2, 51.2, 1.2, CR), box(72, 57, 74.4, 58.2, .9, WD), box(74.4, 47, 75.2, 47.8, 1.1, 'barrel', '#3f8f5a'),
    box(68, 46, 69.2, 52, .1, AW, '#3f8f5a', H + .2), box(68, 62, 69.2, 63.2, 1.2, CR),
    // ---- net yard (x 5-24, z 48-70): boats on trailers, net shed, drying-rack boards
    box(8, 52, 10.4, 58, 1.4, MT, '#2c6fa8'), box(15, 50, 17.4, 56, 1.4, MT, white), box(19, 58, 23, 58.3, 1.8, WD),
    box(10, 61, 17, 66, 3.5, P, pink), box(19.5, 64, 20.7, 65.2, 1.2, CR),
    // ---- south: harbour road (z 66-74), bus depot / attacker spawn (x 5-44, z 70-84)
    box(44, 74, 60, 83.4, 5, P, terra), box(60, 74, 75.4, 83.4, 4.5, P, mustard), box(.6, 76, 16, 83.4, 4.5, P, teal),
    box(30, 80.4, 40, 82.9, 3, MT, '#d0a020'), box(18, 73, 19.2, 74.2, 1.2, CR), box(54, 68, 55.2, 69.2, 1.2, CR), box(62, 70.5, 65, 71.1, 1.0, 'barrier'),
    box(46, 66, 47.2, 67.2, 1.2, CR),
    ...perimeter(W, D, 5, CN, '#5a5f66'),
  ];
  return finish({
    id: 'quay', name: 'Monsoon Quay', w: W, d: D,
    theme: {
      sky: ['#070b14', '#24344a', '#0d1118'], fog: ['#1b2532', 16, 85], sun: ['#a9bedf', 1.1, [-22, 48, 26]],
      hemi: ['#6d84a8', '#2b2a28', 1.5], amb: .45, ground: 'asphalt', exposure: 1.3, lampLight: '#ffc27a', rain: true, paint: false,
      lamps: [[1.2, 10.5], [33, 21.2], [58.8, 21.2], [36.6, 43], [56.8, 44.6], [74.8, 43.6], [24.6, 71], [48.6, 73.4]],
    },
    boxes: b,
    spawns: [[2, 6], [10, 24], [3, 50], [12, 68], [21, 36], [30.5, 42], [35, 25], [44, 38], [62, 25], [73, 31], [72, 62], [58, 70], [30, 74], [8, 72], [35, 66], [52, 12], [20, 15], [4, 28]],
    packs: [[3, 40], [12, 39], [35.5, 44], [64, 36], [44, 70]],
    teamSpawns: [
      [[20, 75], [23, 75], [26, 75], [29, 75], [32, 75], [35, 75], [38, 75], [21.5, 78], [24.5, 78], [27.5, 78]],
      [[35, 13], [37.5, 13], [40, 13], [42.5, 13], [35, 16.5], [37.5, 16.5], [40, 16.5], [42.5, 16.5]],
    ],
    sites: [{ n: 'A', x: 10, z: 16, r: 4.5 }, { n: 'B', x: 64, z: 33, r: 4.5 }],
  });
}

const MAPS = [yard(), warehouse(), outpost(), sandstone(), quay()];
module.exports = { MAPS };
