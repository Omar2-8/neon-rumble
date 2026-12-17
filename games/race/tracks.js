// Apex Rush — track data and the shared centreline sampler.
//
// Each track is a closed loop of control points [x, y, z, width?, surface?] (metres; y = elevation, up).
// The loop is a centripetal Catmull-Rom spline; the driving direction is increasing control-point order and the
// start/finish line is at control point 0. sampleTrack() turns it into evenly spaced points (~2 m) that both the
// server (progress, laps, resets) and the client (mesh, physics, minimap) use, so the client never resamples.
//
// Conventions shared with the client:
//   yaw   — heading angle about +Y: forward = (sin(yaw), 0, cos(yaw)), i.e. yaw = atan2(dx, dz).
//           (A three.js object built with its nose along +Z faces the travel direction with rotation.y = yaw.)
//   s[i]  — surface code per sample: 0 asphalt, 1 gravel, 2 dirt.
//   w[i]  — full road width at the sample (barriers sit at w/2 + 4 m on each side).
//   pts[0] is on the start/finish line; grid slots are behind it (towards the end of the array).

const SURF = { asphalt: 0, gravel: 1, dirt: 2 };
const SURF_NAMES = ['asphalt', 'gravel', 'dirt'];

const TRACKS = [
  // 1 ── Harbour Loop: flat, fast city waterfront. A long quay straight into a heavy stop at the ferry terminal, a fast
  // kink and a long left along the warehouses, a quick left-right through the old customs house, two tight city-block
  // corners, the long marina sweeper and a run of esses back onto the quay.
  {
    id: 'harbour', name: 'Harbour Loop', laps: 3, width: 14,
    theme: {
      sky: ['#3d78c4', '#cfe3f5', '#e9eef2'], fog: ['#c9d9e6', 220, 1100], sun: ['#fff3dc', 2.6, [-180, 260, 140]],
      hemi: ['#cfe2ff', '#5e6a55', 1.6], ground: 'asphalt', kerbs: ['#e8443a', '#f4f4f4'],
    },
    scenery: [{ type: 'buildings', density: 0.9 }, { type: 'lights', density: 0.5 }, { type: 'trees', density: 0.25 }, { type: 'cones', density: 0.2 }],
    ctrl: [
      [-123, 0, 334], [53, 0, 336], [220, 0, 334], [268, 0, 327], [290, 0, 304], [296, 0, 264], [297, 0, 202],
      [317, 0, 141], [370, 0, 88], [396, 0, 26], [387, 0, -35], [352, 0, -75], [299, 0, -88], [264, 0, -88],
      [242, 0, -110], [211, 0, -114], [158, 0, -113], [119, 0, -119], [101, 0, -141], [97, 0, -185], [88, 0, -220],
      [62, 0, -246], [18, 0, -257], [-70, 0, -257], [-176, 0, -260], [-264, 0, -246], [-326, 0, -202],
      [-356, 0, -132], [-356, 0, -62], [-330, 0, 0], [-282, 0, 44], [-264, 0, 106], [-286, 0, 167], [-321, 0, 229],
      [-326, 0, 282], [-304, 0, 321], [-264, 0, 333],
    ],
  },
  // 2 ── Red Canyon: wide, sandy desert run built for big drifts. A long climb through sweeping canyon curves to the
  // mesa top, a hairpin at the rim, then a fast flowing descent through the dry riverbed back to the line.
  {
    id: 'canyon', name: 'Red Canyon', laps: 3, width: 15,
    theme: {
      sky: ['#4a86c8', '#f3d3a4', '#e7c493'], fog: ['#e6c39a', 260, 1250], sun: ['#ffe1b0', 3.0, [220, 300, -120]],
      hemi: ['#ffe7c4', '#9a5a34', 1.5], ground: 'sand', kerbs: ['#d8402a', '#f3e7d0'],
    },
    scenery: [{ type: 'rocks', density: 0.9 }, { type: 'cacti', density: 0.6 }, { type: 'cones', density: 0.1 }],
    ctrl: [
      [0, 0.3, 386], [147, 0.5, 385], [276, 3, 359], [368, 11, 294], [405, 20, 202], [386, 29, 110], [322, 37, 55],
      [239, 44, 18], [184, 48, -46], [193, 52, -129], [258, 56, -193], [340, 58, -239], [386, 58, -322],
      [359, 56, -405], [276, 50, -442], [184, 42, -423], [120, 34, -368], [64, 28, -294], [-9, 24, -258],
      [-101, 22, -276], [-184, 22, -331], [-285, 23, -350], [-368, 24, -294], [-396, 22, -202], [-359, 18, -120],
      [-285, 14, -64], [-239, 10, 9], [-248, 6, 101], [-304, 3, 184], [-322, 1.5, 276], [-267, 0.6, 359],
      [-147, 0.3, 386],
    ],
  },
  // 3 ── Pinecrest Rally: narrow forest stage. Asphalt start, then loose gravel climbing over blind crests to a
  // hairpin at the ridge, a dirt section across the hilltop with a switchback descent, and asphalt back to the line.
  {
    id: 'pinecrest', name: 'Pinecrest Rally', laps: 3, width: 12,
    theme: {
      sky: ['#5d8fc4', '#dfe9e8', '#c8d4c8'], fog: ['#b9c8bf', 150, 820], sun: ['#fff0d0', 2.3, [-120, 220, 160]],
      hemi: ['#d8e6ff', '#3c4a2c', 1.5], ground: 'grass', kerbs: ['#e8443a', '#f4f4f4'],
    },
    scenery: [{ type: 'trees', density: 1 }, { type: 'rocks', density: 0.35 }, { type: 'cones', density: 0.2 }],
    ctrl: [
      [-103, 10, 274, 13], [34, 10, 276, 13], [145, 11, 265, 13], [222, 14, 231], [257, 19, 171, 12, 'gravel'],
      [257, 25, 103, 12, 'gravel'], [282, 29, 43, 12, 'gravel'], [282, 26, -26, 12, 'gravel'],
      [257, 30, -85, 12, 'gravel'], [274, 36, -145, 12, 'gravel'], [291, 40, -205, 12, 'gravel'],
      [265, 41, -248, 12, 'gravel'], [219, 40, -239, 12, 'gravel'], [188, 37, -188, 12, 'gravel'],
      [145, 31, -128, 12, 'gravel'], [94, 26, -85, 11, 'dirt'], [34, 24, -68, 11, 'dirt'],
      [-17, 26, -103, 11, 'dirt'], [-34, 30, -162, 11, 'dirt'], [-77, 33, -214, 11, 'dirt'],
      [-145, 34, -231, 11, 'dirt'], [-214, 33, -214, 11, 'dirt'], [-256, 30, -162, 11, 'dirt'],
      [-248, 25, -103, 11, 'dirt'], [-188, 21, -68, 11, 'dirt'], [-154, 18, -26, 11, 'dirt'],
      [-180, 16, 17, 12, 'dirt'], [-248, 14, 34], [-291, 12, 86], [-282, 11, 154, 13], [-239, 10, 222, 13],
      [-188, 10, 265, 13],
    ],
  },
  // 4 ── Neon Docklands: night-time container terminal. Tight and technical: a hairpin at the end of the main
  // straight, square corners between the stacks, a ramp up onto the pier with a hairpin at its end, a chicane past
  // the cranes and a twisting final sector.
  {
    id: 'docklands', name: 'Neon Docklands', laps: 3, width: 13,
    theme: {
      sky: ['#04050d', '#1a1240', '#07060f'], fog: ['#0d0b22', 120, 650], sun: ['#8fa6ff', 0.6, [100, 200, -80]],
      hemi: ['#4b4c9a', '#120c18', 0.7], ground: 'asphalt', night: true, lamps: true, kerbs: ['#ff2d95', '#20e3ff'],
    },
    scenery: [{ type: 'buildings', density: 0.8 }, { type: 'lights', density: 1 }, { type: 'cones', density: 0.4 }],
    ctrl: [
      [-135, 0, 180, 15], [0, 0, 180, 15], [99, 0, 180], [144, 0, 171], [164, 0, 144], [151, 0, 115], [117, 0, 106],
      [45, 0, 108], [14, 0, 97], [0, 0, 68], [0, 0, 9], [13, 0, -22], [45, 0, -34], [126, 0.25, -36], [185, 1.2, -52],
      [216, 3, -90], [225, 5, -153], [216, 6, -202], [180, 6, -225], [99, 5, -229], [27, 3, -220], [-36, 1.4, -207],
      [-70, 0, -190], [-105, 0, -198], [-140, 0, -180], [-180, 0, -153], [-216, 0, -117], [-220, 0, -54],
      [-207, 0, 0], [-162, 0, 18], [-108, 0, 27], [-72, 0, 45], [-76, 0, 77], [-117, 0, 90], [-180, 0, 99],
      [-220, 0, 126], [-211, 0, 167], [-180, 0, 180, 15],
    ],
  },
  // 5 ── Glacier Pass: snowy mountain road. Climb from the valley through three hairpin switchbacks to the pass,
  // then a long, fast, sweeping downhill back to the valley floor — brave lines win here.
  {
    id: 'glacier', name: 'Glacier Pass', laps: 2, width: 14,
    theme: {
      sky: ['#5a8cc9', '#e7f0f8', '#f4f7fa'], fog: ['#dfe8f0', 200, 1100], sun: ['#fff6e6', 2.4, [150, 260, 200]],
      hemi: ['#e3eeff', '#8995a3', 1.6], ground: 'snow', kerbs: ['#2a6fdb', '#f4f4f4'],
    },
    scenery: [{ type: 'snowbanks', density: 0.9 }, { type: 'trees', density: 0.5 }, { type: 'rocks', density: 0.5 }],
    ctrl: [
      [-240, 1.5, 360], [-96, 1, 364], [48, 1.5, 356], [176, 4, 328], [264, 9, 280], [320, 15, 224], [336, 20, 168],
      [312, 24, 128], [256, 29, 120], [176, 36, 120], [120, 41, 118], [84, 44, 108], [76, 45.5, 84], [92, 47, 64],
      [128, 49, 60], [200, 54, 58], [264, 59, 56], [304, 62, 44], [313, 63, 20], [296, 64, 0], [264, 65, -4],
      [184, 70, -7], [104, 75, -12], [48, 79, -40], [24, 83, -96], [32, 85, -160], [64, 86, -216], [32, 81, -264, 15],
      [-40, 75, -288, 15], [-128, 68, -272, 15], [-192, 62, -224, 15], [-224, 56, -160, 15], [-208, 50, -88, 15],
      [-160, 44, -32, 15], [-144, 39, 32, 15], [-184, 33, 96, 15], [-256, 27, 128, 15], [-320, 20, 176, 15],
      [-344, 15, 240, 15], [-336, 10, 304, 15], [-296, 4, 352, 15],
    ],
  },
  // 6 ── Sunset Ridge: wide, rolling grass circuit at golden hour. A long pit straight into a fast right-hander, a climb
  // through a flowing complex to the ridge top, a hairpin-and-esses section and a long sweeping descent back to
  // the line. Wide (16 m) for overtaking; every corner has a clear line and run-off.
  {
    id: 'sunset', name: 'Sunset Ridge', laps: 3, width: 16,
    theme: {
      sky: ['#26386f', '#ff9a5c', '#ffd7a0'], fog: ['#f2b98e', 210, 1050], sun: ['#ffb36e', 2.7, [260, 110, -170]],
      hemi: ['#ffd2ac', '#4a4630', 1.35], ground: 'grass', kerbs: ['#2a6fdb', '#f4f4f4'],
    },
    scenery: [{ type: 'trees', density: 0.55 }, { type: 'rocks', density: 0.3 }, { type: 'lights', density: 0.2 }, { type: 'cones', density: 0.3 }],
    ctrl: [
      [-160, 0, 330], [-20, 0, 332], [120, 1, 330], [230, 3, 318], [300, 6, 280], [320, 9, 225],
      [292, 12, 180], [235, 14, 165], [205, 15, 135], [215, 16, 95], [265, 18, 60], [300, 20, 10],
      [290, 21, -45], [240, 21, -80], [170, 20, -85], [120, 18, -60], [80, 15, -20], [30, 12, -5],
      [-25, 10, -25], [-55, 8, -70], [-40, 6, -125], [10, 5, -165], [80, 6, -190], [150, 8, -215],
      [160, 11, -265], [110, 14, -300], [30, 15, -305], [-50, 13, -290], [-130, 11, -295], [-210, 9, -270],
      [-260, 7, -215], [-275, 5, -150], [-250, 4, -85], [-290, 3, -30], [-340, 2, 30], [-345, 1, 100],
      [-300, 0.5, 150], [-250, 0, 200], [-275, 0, 260], [-240, 0, 310],
    ],
  },
  // 7 ── Marina Sprint: short street circuit along the sea front (4 laps). A flat-out quay straight, a sweeping right-hand
  // turn, a tight switchback through the old town, a hairpin, a zig-zag chicane section and a kink back onto the quay.
  {
    id: 'marina', name: 'Marina Sprint', laps: 4, width: 13,
    theme: {
      sky: ['#2a7fd4', '#bfe6ff', '#eaf6ff'], fog: ['#cfe8f5', 240, 1200], sun: ['#fff6e0', 2.7, [100, 300, 200]],
      hemi: ['#d6ecff', '#7a8a8c', 1.7], ground: 'asphalt', kerbs: ['#ff7a1a', '#f4f4f4'],
    },
    scenery: [{ type: 'buildings', density: 0.7 }, { type: 'lights', density: 0.6 }, { type: 'trees', density: 0.2 }, { type: 'cones', density: 0.3 }],
    ctrl: [
      [-150, 0, 150], [-40, 0, 150], [70, 0, 150], [150, 0, 149], [210, 0, 138], [243, 0, 102], [238, 0, 62], [200, 0, 40], [140, 0, 45], [85, 0, 58],
      [40, 0, 50], [18, 0, 25], [10, 0, -12], [25, 0, -48], [65, 0, -68], [110, 0, -62], [150, 0, -70], [190, 0, -85], [218, 0, -118], [195, 0, -152], [140, 0, -162],
      [70, 0, -166], [20, 0, -152], [-25, 0, -176], [-75, 0, -150], [-125, 0, -170], [-170, 0, -148], [-215, 0, -110], [-235, 0, -55], [-225, 0, 5], [-200, 0, 40], [-214, 0, 85], [-196, 0, 128], [-172, 0, 146],
    ],
  },
];

// ───────────────────────── sampling ─────────────────────────
const SPACING = 2;
const r2 = v => Math.round(v * 100) / 100;

function cr(p0, p1, p2, p3, t) { // centripetal Catmull-Rom between p1 and p2 (Barry–Goldman pyramid)
  const knot = (a, b) => Math.max(1e-4, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])));
  const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
  const u = t1 + (t2 - t1) * t, out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const a1 = ((t1 - u) * p0[k] + (u - t0) * p1[k]) / (t1 - t0);
    const a2 = ((t2 - u) * p1[k] + (u - t1) * p2[k]) / (t2 - t1);
    const a3 = ((t3 - u) * p2[k] + (u - t2) * p3[k]) / (t3 - t2);
    const b1 = ((t2 - u) * a1 + (u - t0) * a2) / (t2 - t0);
    const b2 = ((t3 - u) * a2 + (u - t1) * a3) / (t3 - t1);
    out[k] = ((t2 - u) * b1 + (u - t1) * b2) / (t2 - t1);
  }
  return out;
}

function sampleTrack(track) {
  const C = track.ctrl, M = C.length, defW = track.width || 14;
  const W = C.map(c => (Number.isFinite(c[3]) ? c[3] : defW));
  const S = C.map(c => SURF[c[4]] || 0);
  // 1) dense polyline along the spline, carrying width and surface
  const dense = []; // [x, y, z, w, s]
  for (let i = 0; i < M; i++) {
    const p0 = C[(i - 1 + M) % M], p1 = C[i], p2 = C[(i + 1) % M], p3 = C[(i + 2) % M];
    const chord = Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]);
    const n = Math.max(8, Math.ceil(chord / 0.25));
    for (let j = 0; j < n; j++) {
      const t = j / n, p = cr(p0, p1, p2, p3, t), sm = t * t * (3 - 2 * t);
      dense.push([p[0], p[1], p[2], W[i] + (W[(i + 1) % M] - W[i]) * sm, t < 0.5 ? S[i] : S[(i + 1) % M]]);
    }
  }
  // 2) arc length, then resample at an even spacing close to SPACING
  const D = dense.length, cum = new Float64Array(D + 1);
  for (let i = 0; i < D; i++) {
    const a = dense[i], b = dense[(i + 1) % D];
    cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  const len = cum[D], N = Math.max(20, Math.round(len / SPACING)), step = len / N;
  const pts = [], w = [], s = [];
  for (let i = 0, j = 0; i < N; i++) {
    const d = i * step;
    while (cum[j + 1] < d) j++;
    const a = dense[j], b = dense[(j + 1) % D], f = (d - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    pts.push([r2(a[0] + (b[0] - a[0]) * f), r2(a[1] + (b[1] - a[1]) * f), r2(a[2] + (b[2] - a[2]) * f)]);
    w.push(r2(a[3] + (b[3] - a[3]) * f));
    s.push(f < 0.5 ? a[4] : b[4]);
  }
  // 3) starting grid: 8 slots behind the line, 2 abreast, staggered (odd slots 4.5 m further back)
  const at = back => { // point `back` metres behind pts[0], with tangent
    let f = N - back / step; f = ((f % N) + N) % N;
    const i0 = Math.floor(f), i1 = (i0 + 1) % N, k = f - i0, a = pts[i0], b = pts[i1];
    const pa = pts[(i0 - 1 + N) % N], pb = pts[(i1 + 1) % N];
    const tx = pb[0] - pa[0], tz = pb[2] - pa[2], tl = Math.hypot(tx, tz) || 1;
    return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, z: a[2] + (b[2] - a[2]) * k, tx: tx / tl, tz: tz / tl, w: w[i0] };
  };
  const grid = [];
  for (let k = 0; k < 8; k++) {
    const row = k >> 1, side = k & 1 ? -1 : 1, p = at(7 + row * 9 + (k & 1) * 4.5);
    const off = side * Math.min(3.4, p.w * 0.22); // lateral offset from the centreline, alternating sides
    grid.push({ x: r2(p.x + p.tz * off), y: r2(p.y), z: r2(p.z - p.tx * off), yaw: r2(Math.atan2(p.tx, p.tz)) });
  }
  return {
    id: track.id, name: track.name, laps: track.laps, theme: track.theme, scenery: track.scenery || [],
    pts, w, s, N, cpEvery: Math.floor(N / 10), grid, len: Math.round(len),
  };
}

module.exports = { TRACKS, sampleTrack, SURF, SURF_NAMES };
