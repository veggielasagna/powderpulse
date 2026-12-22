// Draws a course: 64 m pieces of terrain built a few rows per frame ahead of you, plus everything standing on it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { course, groundH, railAt, mulberry32 } from './world.js';
import { scene, toon, ink, withInk, casts, quality, sharedUniforms, LIGHT_GLSL, U } from './gfx.js';

const TAU = Math.PI * 2, LEN = 64, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const M = {
  terrain: toon(0xffffff, 0xffffff, { terrain: true, vcol: true, rim: .22, step: .20 }),
  tree: toon(0xffffff, 0xffffff, { vcol: true, sway: true, rim: .55, step: .02, soft: .06, snow: .92 }),
  rock: toon(0x6a5f7c, 0x2b2a4c, { rim: .4, snow: 1, soft: .04 }),
  wood: toon(0x8a5f49, 0x3d2838, { rim: .5, snow: .9 }),
  pole: toon(0xe4e6f2, 0x6d74a6, { rim: .4 }), metal: toon(0xb9c0dc, 0x3f4674, { rim: .5, spec: 1.1 }),
  stone: toon(0x9c98ac, 0x3b3b62, { rim: .35, snow: .75 }), dark: toon(0x2c2f49, 0x111429, { rim: .5, snow: .9 }),
  brickA: toon(0x9a5648, 0x3a1f38, { facade: true, rim: .2 }), brickB: toon(0x6f7596, 0x262a4d, { facade: true, rim: .2 }), brickC: toon(0xb08a6c, 0x44304a, { facade: true, rim: .2 }),
  trimA: toon(0xc9bfc0, 0x4a4467, { rim: .3, snow: 1 }), awnR: toon(0xb8485a, 0x4a1e3c, { rim: .3, snow: .8, side: THREE.DoubleSide }), awnT: toon(0x3f8a94, 0x183b58, { rim: .3, snow: .8, side: THREE.DoubleSide }),
  bulb: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 2.1, 1.0) }), lampOn: new THREE.MeshBasicMaterial({ color: new THREE.Color(5.0, 3.3, 1.7) }),
  flagR: toon(0xd8566f, 0x5a2348, { side: THREE.DoubleSide, glow: .12 }), flagT: toon(0x4fb4c4, 0x1d4a6c, { side: THREE.DoubleSide, glow: .12 }), flagA: toon(0xf0b552, 0x7a4a3a, { side: THREE.DoubleSide, glow: .15 }),
  ink: ink(.035), inkTree: ink(.05, true), inkRock: ink(.05)
};
M.wire = toon(0x14162a, 0x14162a); M.wire.noCast = M.bulb.noCast = true;
/* soft pools of lamplight on the snow, and halos round the lamps */
const poolMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, uniforms: sharedUniforms(),
  vertexShader: `attribute vec2 aP; varying vec2 vP; varying vec3 vW; void main(){ vP = aP; vW = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `${LIGHT_GLSL} varying vec2 vP; varying vec3 vW; void main(){ float r = length(vP); float k = pow(max(1.0-r,0.0),1.7)*exp(-pow(distance(cameraPosition,vW)*uFogK*1.2,2.0)); gl_FragColor = vec4(vec3(1.25,.70,.34)*k*.62,1.0); }`
});
const haloMat = new THREE.PointsMaterial({ size: 4.2, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: new THREE.Color(1.1, .72, .40), map: (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,.75)'); r.addColorStop(.2, 'rgba(255,255,255,.26)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })() });

/* ---------- Signs and painted snow ---------- */
function canvasTex(w, h, fn) { const c = document.createElement('canvas'); c.width = w; c.height = h; fn(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
const FONT = '"Chakra Petch","Trebuchet MS",sans-serif';
const banner = (word, bg, fg, bar) => canvasTex(1024, 128, (g, w, h) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = bar; g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8);
  g.fillStyle = fg; g.font = `600 70px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; if ('letterSpacing' in g) g.letterSpacing = '22px'; g.fillText(word, w / 2 + 11, h / 2 + 5); });
const bannerCache = {};
const bannerMat = word => bannerCache[word] ||= toon(0xffffff, 0x6a6a9a, { map: banner(word, '#20264c', '#f4f1ff', '#e58a7a'), glow: .22, side: THREE.DoubleSide, rim: 0 });
const NEON = [['NOODLES', '#ff8a5c'], ['RECORDS', '#6fe0ff'], ['BAKERY', '#ffd27a'], ['ARCADE', '#ff7ac8'], ['LAUNDRY', '#8fd0ff'], ['BOOKS', '#b7ffb0'], ['DINER', '#ff6a6a'], ['CAMERAS', '#ffe0a0'], ['FLOWERS', '#ff9ad0'], ['REPAIRS', '#9fb8ff']];
const neonMats = NEON.map(([w, c]) => { const t = canvasTex(512, 96, (g, W, H) => { g.font = `600 62px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; if ('letterSpacing' in g) g.letterSpacing = '10px'; g.lineJoin = 'round';
  g.strokeStyle = c; g.lineWidth = 7; g.strokeText(w, W / 2, H / 2 + 4); g.globalCompositeOperation = 'destination-out'; g.lineWidth = 2; g.fillText(w, W / 2, H / 2 + 4); });
  return new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, color: new THREE.Color(2.6, 2.6, 2.6) }); });
/* jump faces: groomed snow with chevrons that point to the lip */
const kickTex = (edge, chev) => canvasTex(256, 512, (g, w, h) => {
  g.fillStyle = '#eef2ff'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(120,135,190,.20)'; for (let x = 4; x < w; x += 9) g.fillRect(x, 0, 3, h);
  g.fillStyle = edge; g.fillRect(0, 0, 11, h); g.fillRect(w - 11, 0, 11, h); g.fillRect(0, 0, w, 34);
  g.strokeStyle = chev; g.lineWidth = 15; g.lineJoin = 'miter'; for (const y of [120, 215, 310]) { g.beginPath(); g.moveTo(w * .30, y + 44); g.lineTo(w / 2, y); g.lineTo(w * .70, y + 44); g.stroke(); }
});
const kickMats = [toon(0xffffff, 0x7b84bc, { map: kickTex('#d8566f', 'rgba(216,86,111,.55)'), decal: true, soft: .12, rim: 0 }), toon(0xffffff, 0x7b84bc, { map: kickTex('#4aa9bd', 'rgba(74,169,189,.55)'), decal: true, soft: .12, rim: 0 }), toon(0xffffff, 0x7b84bc, { map: kickTex('#f0a43c', 'rgba(240,164,60,.65)'), decal: true, soft: .12, rim: 0 })];
const dashMat = toon(0xffffff, 0x8a80b0, { decal: true, soft: .12, rim: 0, map: canvasTex(128, 32, (g, w, h) => { g.fillStyle = '#d8566f'; g.fillRect(0, 0, w, h); g.fillStyle = '#f3f3ff'; for (let x = -32; x < w; x += 64) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 32, 0); g.lineTo(x + 64, 0); g.lineTo(x + 32, h); g.fill(); } }) });
dashMat.uniforms.map.value.wrapS = THREE.RepeatWrapping;

/* ---------- Trees: drooping snow-loaded branches ---------- */
function pineGeo(seed, tiers, seg) {
  const r = mulberry32(seed), pos = [], colr = [], idx = [];
  const green = [[.075, .20, .185], [.095, .235, .20], [.06, .165, .175]], bark = [.17, .095, .085];
  const put = (x, y, z, c, k = 1) => { pos.push(x, y, z); colr.push(c[0] * k, c[1] * k, c[2] * k); return pos.length / 3 - 1; };
  const H = 7.2 + r() * 1.6;
  for (let i = 0, base = pos.length / 3; i <= 6; i++) { const a = i / 6 * TAU; put(Math.cos(a) * .34, 0, Math.sin(a) * .34, bark); put(Math.cos(a) * .20, 2.2, Math.sin(a) * .20, bark, .6); if (i < 6) { const b = base + i * 2; idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3); } }
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1), y = 1.35 + (H - 2.2) * Math.pow(k, .92), R = (2.45 - 2.0 * k) * (.92 + r() * .16), h = (H - 1.2) / tiers * 1.75 * (1 - k * .15), tw = r() * TAU, c = green[t % 3], ox = (r() - .5) * .14, oz = (r() - .5) * .14;
    const rows = [[.05, h, .75], [.42, h * .52, .95], [.80, h * .14, 1.1], [1, -h * .10, .78], [.55, h * .10, .30]];
    const b = pos.length / 3;
    for (let j = 0; j < rows.length; j++) for (let i = 0; i <= seg; i++) {
      const a = i / seg * TAU + tw, tip = i % 2 ? 1 : .70, wob = 1 + Math.sin(i * 12.9 + t * 7.7) * .10, rr = R * rows[j][0] * (j === 0 ? 1 : j === 1 ? .5 + .5 * tip : tip) * (i === seg ? 1 + Math.sin(t * 7.7) * .10 : wob);
      put(ox + Math.cos(a) * rr, y + rows[j][1] - (j >= 2 ? (tip - .7) * h * .42 : 0), oz + Math.sin(a) * rr, c, rows[j][2]);
    }
    for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < seg; i++) { const p = b + j * (seg + 1) + i, q = p + seg + 1; idx.push(p, p + 1, q, p + 1, q + 1, q); }
  }
  let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aC', new THREE.Float32BufferAttribute(colr, 3)); g.setIndex(idx);
  // half-smooth normals: facets still read, without looking like paper
  const smooth = g.clone(); smooth.computeVertexNormals(); const sn = smooth.toNonIndexed().attributes.normal.array;
  g = g.toNonIndexed(); g.computeVertexNormals(); const n = g.attributes.normal; for (let i = 0; i < n.array.length; i++) n.array[i] = n.array[i] * .5 + sn[i] * .5; g.normalizeNormals();
  return withInk(g);
}
const pines = [pineGeo(3, 6, 14), pineGeo(8, 7, 12), pineGeo(21, 5, 16)];
const rocks = [1, 2, 3].map(s => { const r = mulberry32(s * 77), g0 = new THREE.IcosahedronGeometry(1, 2), p = g0.attributes.position, cut = Array.from({ length: 9 }, () => { const v = new THREE.Vector3(r() - .5, r() - .35, r() - .5).normalize(); return [v, .62 + r() * .25]; }), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); for (const [n, d] of cut) { const k = v.dot(n); if (k > d) v.addScaledVector(n, d - k); } p.setXYZ(i, v.x * 1.5, v.y * 1.0, v.z * 1.2); } g0.computeVertexNormals(); return withInk(g0); });

/* ---------- Batching: everything that never moves on one piece of course becomes one mesh per material ---------- */
class Batch {
  constructor() { this.b = new Map(); this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); }
  add(mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, outline = null) {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone());
    this.m.compose(new THREE.Vector3(x, y, z), this.q.setFromEuler(this.e.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)); g.applyMatrix4(this.m);
    const put = (m, h) => { if (!this.b.has(m)) this.b.set(m, []); this.b.get(m).push(h); };
    if (outline) { const o = g.clone(); o.deleteAttribute('uv'); withInk(o); put(outline, o); }
    put(mat, g);
  }
  flush(group) {
    for (const [mat, list] of this.b) {
      const names = ['position', 'normal', ...(mat.map || mat.uniforms?.map?.value || mat.defines?.HAS_UV ? ['uv'] : []), ...(mat.defines?.HAS_T ? ['aT'] : []), ...(mat.uniforms?.uW ? ['aS'] : [])];
      for (const g of list) for (const k of Object.keys(g.attributes)) if (!names.includes(k)) g.deleteAttribute(k);
      const g = mergeGeometries(list); list.forEach(x => x.dispose()); const mesh = own(new THREE.Mesh(g, mat));
      if (mat.uniforms?.uShade && !mat.polygonOffset && !mat.noCast) casts(mesh); group.add(mesh);
    }
  }
}
const own = o => { o.userData.own = true; return o; };
const box = new THREE.BoxGeometry(1, 1, 1), cyl = new THREE.CylinderGeometry(1, 1, 1, 10), ball = new THREE.SphereGeometry(1, 10, 8);
const flag = (() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -1, 0, 1.7, -.5, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, .5], 2)); g.computeVertexNormals(); return g; })();
/* a patch of paint that follows the snow */
function patch(x0, x1, z0, z1, nx, nz, lift, uvs = 1) {
  const p = [], u = [], idx = []; for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { const x = x0 + (x1 - x0) * i / nx, z = z0 + (z1 - z0) * j / nz; p.push(x, groundH(x, z) + lift, z); u.push(1 - i / nx * uvs, j / nz); }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1; idx.push(a, c, b, b, c, c + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
/* past the rideable walls the mountain breaks into ridges and rock */
function groundVis(x, z) {
  const h = groundH(x, z), ax = Math.abs(x); if (course.skate || ax < 71) return h;
  const t = clamp((ax - 71) / 60, 0, 1), k = t * t * (3 - 2 * t), n = course.n;
  return h + k * ((1 - Math.abs(n(x * .021 + 9, z * .017))) * 46 - 22 + n(x * .06, z * .06) * 11);
}

/* ---------- One 64 m piece ---------- */
function xLines() {
  const s = quality.step, out = [], inner = course.skate ? 40 : 46; for (let x = 0; x < inner; x += s) out.push(x);
  let x = inner, d = s * 1.2; const edge = course.skate ? 52 : 150; while (x < edge) { out.push(x); d *= course.skate ? 1.5 : 1.13; x += d; } out.push(edge);
  return Float32Array.from([...out.slice(1).reverse().map(v => -v), ...out]);
}
function zRows(z0, z1) {
  const c = course, e = .002, br = [];
  for (const k of c.kickers) br.push([k.z + k.len - e, k.z + k.len + e]);
  for (const k of c.cliffs) br.push([k.z - e, k.z + 1.5]);
  for (const s of c.stairs) for (let i = 0; i < s.n; i++) { const w = s.len / s.n; br.push([s.z + w * (i + .82), s.z + w * (i + 1) - e]); }
  br.sort((a, b) => a[0] - b[0]);
  const near = br.filter(b => b[1] > z0 - 3 && b[0] < z1 + 3), rows = [], step = c.skate ? 1 : quality.step, n = Math.round(LEN / step);
  const span = (z, half) => { let a = z - half, b = z + half; for (const w of near) { if (w[1] <= z + 1e-4) a = Math.max(a, w[1]); if (w[0] >= z - 1e-4) b = Math.min(b, w[0]); } return [a, b]; };
  for (let i = 0; i <= n; i++) {
    const z = z0 + LEN * i / n, w = near.find(b => z > b[0] - .06 && z < b[1] + .06), edge = i === 0 || i === n;
    if (w && !edge) continue; rows.push(w && z > w[0] && z < w[1] ? { z, a: w[0], b: w[1], o: 1 } : { z, a: span(z, .5)[0], b: span(z, .5)[1], o: 1 });
  }
  for (const w of near) { if (w[0] < z0 || w[1] > z1) continue; rows.push({ z: w[0], a: span(w[0], .5)[0] - .01, b: w[0], o: 0 }, { z: w[0], a: w[0], b: w[1], o: 2 }, { z: w[1], a: w[0], b: w[1], o: 0 }, { z: w[1], a: w[1], b: span(w[1], .5)[1] + .01, o: 2 });
    if (w[1] - w[0] > 1) rows.push({ z: (w[0] + w[1]) / 2, a: w[0], b: w[1], o: 1 }); }
  return rows.sort((p, q) => p.z - q.z || p.o - q.o);
}
class Chunk {
  constructor(i, xs) { this.i = i; this.z0 = i * LEN; this.xs = xs; this.group = new THREE.Group(); this.job = this.build(); this.done = false; }
  work(until) { while (!this.done) { if (this.job.next().done) { this.done = true; scene.add(this.group); } if (performance.now() > until) return; } }
  *build() {
    const c = course, xs = this.xs, nx = xs.length, rows = zRows(this.z0, this.z0 + LEN), nz = rows.length;
    const pos = new Float32Array(nx * nz * 3), nor = new Float32Array(nx * nz * 3), aT = new Float32Array(nx * nz * 4), aC = new Float32Array(nx * nz * 3), hs = new Float32Array(nx);
    const kicks = c.kickers.filter(k => k.z < this.z0 + LEN + 6 && k.z + k.len > this.z0 - 6);
    for (let j = 0; j < nz; j++) {
      const { z, a, b } = rows[j]; for (let i = 0; i < nx; i++) hs[i] = groundVis(xs[i], z);
      for (let i = 0; i < nx; i++) {
        const x = xs[i], k = j * nx + i, i0 = Math.max(0, i - 1), i1 = Math.min(nx - 1, i + 1);
        const dx = (hs[i1] - hs[i0]) / (xs[i1] - xs[i0]), dz = b - a > 1e-4 ? (groundVis(x, b) - groundVis(x, a)) / (b - a) : 0, l = Math.hypot(dx, 1, dz);
        pos[k * 3] = x; pos[k * 3 + 1] = hs[i]; pos[k * 3 + 2] = z; nor[k * 3] = -dx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -dz / l;
        let packed = c.skate ? .75 : 0; for (const q of kicks) if (Math.abs(x - q.x) < q.w + 1.5 && z > q.z - 1 && z < q.z + q.len + .1) packed = 1;
        aT[k * 4] = packed; let t = 1; if (c.skate) { const ax = Math.abs(x); t = ax > 27.5 ? .92 : 1 - .07 * Math.max(0, Math.cos((x + Math.sin(z * .05) * .6) * 1.55)) * (ax < 9 ? 1 : .3); if (ax > 27.2 && ax < 28.4) t = .72; }
        aC[k * 3] = aC[k * 3 + 1] = t; aC[k * 3 + 2] = Math.min(1, t * 1.02);
      }
      if (j % 6 === 5) yield;
    }
    const idx = new Uint32Array((nx - 1) * (nz - 1) * 6); let q = 0;
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, d = a + nx; idx[q++] = a; idx[q++] = d; idx[q++] = b; idx[q++] = b; idx[q++] = d; idx[q++] = d + 1; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('aT', new THREE.BufferAttribute(aT, 4)); g.setAttribute('aC', new THREE.BufferAttribute(aC, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere(); this.group.add(casts(own(new THREE.Mesh(g, M.terrain)))); yield;
    const inZ = z => z >= this.z0 && z < this.z0 + LEN, b = new Batch();
    this.plants(inZ); yield; this.jumps(inZ, b); yield;
    if (c.skate) { this.street(inZ, b); yield; this.town(inZ, b); yield; }
    if (inZ(c.L)) this.arch(b);
    b.flush(this.group);
  }
  plants(inZ) {
    const c = course, m = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), s = new THREE.Vector3();
    const spread = (list, geos, mat, line, fn) => geos.forEach((g, gi) => {
      const mine = list.filter((t, i) => (t.k ?? i) % geos.length === gi); if (!mine.length) return;
      const im = own(new THREE.InstancedMesh(g, mat, mine.length)), om = own(new THREE.InstancedMesh(g, line, mine.length));
      mine.forEach((t, i) => { fn(t); im.setMatrixAt(i, m); om.setMatrixAt(i, m); }); im.computeBoundingSphere(); om.computeBoundingSphere(); im.userData.shared = om.userData.shared = true; this.group.add(casts(im), om); });
    spread(c.trees.filter(t => inZ(t.z)), pines, M.tree, M.inkTree, t => { const r = Math.abs(Math.sin(t.x * 12.9 + t.z * 78.2)); m.compose(v.set(t.x, groundVis(t.x, t.z) - .35, t.z), q.setFromAxisAngle(Y, r * TAU), s.set(t.s * (.92 + r * .2), t.s * (.95 + ((r * 37) % 1) * .3), t.s * (.92 + r * .2))); });
    spread(c.rocks.filter(t => inZ(t.z)), rocks, M.rock, M.inkRock, t => m.compose(v.set(t.x, groundVis(t.x, t.z) + .1 * t.s, t.z), q.setFromAxisAngle(Y, t.r), s.setScalar(t.s)));
  }
  jumps(inZ, b) {
    const c = course;
    c.kickers.forEach((k, i) => {
      if (!inZ(k.z)) return; const w = k.w - (c.skate ? .5 : 1.7), mega = !!k.mega;
      b.add(kickMats[mega ? 2 : i % 2], patch(k.x - w, k.x + w, k.z + .3, k.z + k.len - .01, 8, 20, .035));
      if (c.skate) return;
      const z = k.z + k.len - .6, H = mega ? 5.2 : 3.4, mat = mega ? M.flagA : i % 2 ? M.flagT : M.flagR;   // flags mark the lip, so you can line it up from far away
      for (const s of [-1, 1]) { const x = k.x + s * (k.w + .5), y = groundH(x, z); b.add(M.pole, cyl, x, y + H / 2, z, 0, 0, 0, .06, H, .06, M.ink); b.add(mat, flag, x, y + H, z, 0, s > 0 ? 0 : Math.PI, 0, mega ? 1.25 : .85, mega ? 1.2 : .85, 1); }
    });
    if (!c.skate) for (const cl of c.cliffs) if (inZ(cl.z)) {
      b.add(dashMat, patch(-33, 33, cl.z - .75, cl.z - .02, 66, 1, .04, 24));
      for (const x of [-36, 36]) { const y = groundH(x, cl.z - 1); b.add(M.pole, cyl, x, y + 2, cl.z - 1, 0, 0, 0, .06, 4, .06, M.ink); b.add(M.flagR, flag, x, y + 4, cl.z - 1, 0, x > 0 ? Math.PI : 0, 0, 1.1, 1.1, 1); }
    }
  }
  arch(b) {
    const c = course, z = c.L, y = groundH(0, z), X = 15, word = c.free ? (c.skate ? 'NEXT SPOT' : 'NEXT MOUNTAIN') : 'FINISH';
    for (const s of [-1, 1]) { const g = groundH(s * X, z); b.add(M.dark, box, s * X, (g + y + 11) / 2, z, 0, 0, 0, .7, y + 11 - g + 1, .7, M.ink); b.add(M.flagR, box, s * X, g + 1, z, 0, 0, 0, 1.2, 2, 1.2, M.ink); }
    b.add(M.dark, box, 0, y + 10.9, z, 0, 0, 0, 31, .35, .8, M.ink); b.add(M.dark, box, 0, y + 7.6, z, 0, 0, 0, 31, .2, .5, M.ink);
    b.add(bannerMat(word), new THREE.PlaneGeometry(29, 3), 0, y + 9.2, z - .3, 0, Math.PI);
    for (let x = -14; x <= 14; x += 2) b.add(M.bulb, ball, x, y + 7.35, z, 0, 0, 0, .11, .11, .11);
  }
  street(inZ, b) {
    const c = course;
    for (const r of c.rails) for (let i = 0; i < r.pts.length - 1; i++) {
      const p = r.pts[i], q = r.pts[i + 1]; if (!inZ(p.z)) continue; const len = Math.hypot(q.z - p.z, q.y - p.y), pitch = Math.atan2(q.y - p.y, q.z - p.z), my = (p.y + q.y) / 2, mz = (p.z + q.z) / 2;
      if (r.kind === 'rail') {
        b.add(M.metal, cyl, r.x, my - .03, mz, Math.PI / 2 - pitch, 0, 0, .05, len + .04, .05, M.ink);
        for (let z = p.z + .1; z <= q.z; z += 2.1) { const t = railAt(r, z).y, g = groundH(r.x, z); b.add(M.metal, cyl, r.x, (t + g) / 2 - .05, z, 0, 0, 0, .035, Math.max(.2, t - g), .035, M.ink); }
      } else if (r.kind === 'bench') {
        for (const o of [-.21, 0, .21]) b.add(M.wood, box, r.x + o, my - .04, mz, -pitch, 0, 0, .17, .07, len + .02, M.ink);
        if (i === 0 || i === r.pts.length - 2) { const z = i ? q.z - .3 : p.z + .3, g = groundH(r.x, z); b.add(M.dark, box, r.x, (my + g) / 2 - .06, z, 0, 0, 0, .5, my - g, .09, M.ink); }
      } else {
        b.add(M.stone, box, r.x, my - .5, mz, -pitch, 0, 0, r.w * 2, 1, len + .02, M.ink); b.add(M.metal, box, r.x - r.w, my - .03, mz, -pitch, 0, 0, .06, .06, len + .02); b.add(M.metal, box, r.x + r.w, my - .03, mz, -pitch, 0, 0, .06, .06, len + .02);
      }
    }
    for (const k of c.blocks) { if (!inZ(k.z)) continue; const g = groundH(k.x, k.z); k.top = g + k.h;
      b.add(M.stone, box, k.x, g + (k.h - .6) / 2, k.z, 0, 0, 0, k.w, k.h + .6, k.d, M.ink); const r = mulberry32((k.x * 31 + k.z * 7) | 0);
      for (let i = 0; i < 5; i++) b.add(M.rock, rocks[i % 3], k.x + (r() - .5) * k.w * .75, g + k.h + .02, k.z + (r() - .5) * k.d * .7, 0, r() * 6, 0, .30 + r() * .14, .22 + r() * .1, .30 + r() * .14, M.ink); }
    for (const s of c.stairs) if (inZ(s.z)) for (const x of [-29, 29]) { const y0 = groundH(x, s.z - .3), y1 = groundH(x, s.z + s.len + .3); b.add(M.stone, box, x, (y0 + y1) / 2 + .15, s.z + s.len / 2, Math.atan2(y0 - y1, s.len + .6), 0, 0, 1.1, 1.5, s.len + 1.4, M.ink); }
  }
  town(inZ, b) {
    const c = course, halo = [], pool = { p: [], u: [], i: [] };
    c.buildings.forEach((d, n) => {
      if (!inZ(d.z)) return; const fx = d.side * 35, gy = Math.min(groundH(fx, d.z - d.w / 2), groundH(fx, d.z + d.w / 2)) - .5, H = d.h + 3, mat = [M.brickA, M.brickB, M.brickC][d.kind], r = mulberry32(n * 91 + 5), seed = Math.round(r() * 63) / 64;
      const wall = (w, x, z, ry, st) => { const g = new THREE.PlaneGeometry(w, H); const uv = g.attributes.uv, t = new Float32Array(uv.count * 4); for (let i = 0; i < uv.count; i++) { uv.setXY(i, uv.getX(i) * w, uv.getY(i) * H); t.set([seed, H, w, st], i * 4); } g.setAttribute('aT', new THREE.BufferAttribute(t, 4)); b.add(mat, g, x, gy + H / 2, z, 0, ry); };
      wall(d.w, fx, d.z, -d.side * Math.PI / 2, 1); wall(d.d, fx + d.side * d.d / 2, d.z - d.w / 2, Math.PI, 0); wall(d.d, fx + d.side * d.d / 2, d.z + d.w / 2, 0, 0);
      b.add(M.trimA, box, fx + d.side * d.d / 2, gy + H + .1, d.z, 0, 0, 0, d.d + .5, .5, d.w + .4, M.ink); b.add(M.trimA, box, fx - d.side * .12, gy + 4.1, d.z, 0, 0, 0, .5, .32, d.w, M.ink); b.add(M.trimA, box, fx - d.side * .2, gy + H - .9, d.z, 0, 0, 0, .7, .3, d.w + .2, M.ink);
      if (r() < .6) b.add(M.dark, cyl, fx + d.side * (3 + r() * 4), gy + H + 1.6, d.z + (r() - .5) * d.w * .5, 0, 0, 0, 1.1, 2.6, 1.1, M.ink); else b.add(M.stone, box, fx + d.side * 4, gy + H + 1.1, d.z + (r() - .5) * d.w * .4, 0, 0, 0, 1.6, 1.8, 1.4, M.ink);
      const bays = Math.floor(d.w / 4.6); for (let k = 0; k < bays; k++) { const lz = d.z - d.side * 0 + (-d.w / 2 + 4.6 * (k + .5)); if (r() < .55) b.add(r() < .5 ? M.awnR : M.awnT, box, fx - d.side * .85, gy + 3.55, lz, 0, 0, d.side * .42, 1.8, .07, 4.0, M.ink); }
      if (r() < .62) { const w = Math.min(7, d.w - 3), g = new THREE.PlaneGeometry(w, w * 96 / 512); b.add(neonMats[(r() * neonMats.length) | 0], g, fx - d.side * .42, gy + 5.0, d.z, 0, -d.side * Math.PI / 2); }
    });
    for (const l of c.lamps) { if (!inZ(l.z)) continue; const y = groundH(l.x, l.z), s = -Math.sign(l.x), hx = l.x + s * 1.5;
      b.add(M.dark, cyl, l.x, y + 2.7, l.z, 0, 0, 0, .075, 5.4, .075, M.ink); b.add(M.dark, cyl, l.x, y + .35, l.z, 0, 0, 0, .19, .7, .19, M.ink); b.add(M.dark, cyl, l.x + s * .75, y + 5.35, l.z, 0, 0, Math.PI / 2, .05, 1.6, .05, M.ink); b.add(M.dark, box, hx, y + 5.3, l.z, 0, 0, 0, .75, .14, .36, M.ink); b.add(M.lampOn, box, hx, y + 5.2, l.z, 0, 0, 0, .6, .07, .26);
      halo.push(hx, y + 5.1, l.z); const R = 7.5, K = 10, base = pool.p.length / 3;
      for (let j = 0; j <= K; j++) for (let i = 0; i <= K; i++) { const u = i / K * 2 - 1, v = j / K * 2 - 1, x = clamp(hx + u * R, -34.9, 34.9), z = l.z + v * R; pool.p.push(x, groundH(x, z) + .05, z); pool.u.push(u, v); if (i < K && j < K) { const a = base + j * (K + 1) + i; pool.i.push(a, a + K + 1, a + 1, a + 1, a + K + 1, a + K + 2); } } }
    // strings of bulbs across the street
    for (let z = Math.ceil(this.z0 / 38) * 38 + 9; z < this.z0 + LEN; z += 38) { const A = groundH(-34.8, z) + 9, B = groundH(34.8, z) + 9; let px, py; for (let i = 0; i <= 40; i++) { const t = i / 40, x = -34.8 + 69.6 * t, y = A + (B - A) * t - Math.sin(t * Math.PI) * 1.9; if (i) { b.add(M.wire, box, (x + px) / 2, (y + py) / 2, z, 0, 0, Math.atan2(y - py, x - px), 1.78, .025, .025); b.add(M.bulb, ball, x, y - .13, z, 0, 0, 0, .085, .11, .085); } px = x; py = y; } }
    if (halo.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(halo, 3)); this.group.add(own(new THREE.Points(g, haloMat)));
      const h = new THREE.BufferGeometry(); h.setAttribute('position', new THREE.Float32BufferAttribute(pool.p, 3)); h.setAttribute('aP', new THREE.Float32BufferAttribute(pool.u, 2)); h.setIndex(pool.i); this.group.add(own(new THREE.Mesh(h, poolMat))); }
  }
  dispose() { scene.remove(this.group); this.group.traverse(o => { if (!o.userData.own) return; if (o.isInstancedMesh) o.dispose(); if (!o.userData.shared) o.geometry.dispose(); }); }
}

/* ---------- Streaming ---------- */
const chunks = new Map(); let xs = null; const AHEAD = 440, BEHIND = 40;
export function clearCourse() { chunks.forEach(c => c.dispose()); chunks.clear(); }
export function buildCourse(z) { clearCourse(); xs = xLines(); stream(z, true); }
export function stream(z, now = false) {
  const a = Math.floor((z - BEHIND) / LEN), b = Math.floor((z + AHEAD) / LEN);
  for (const [i, c] of chunks) if (i < a || i > b) { c.dispose(); chunks.delete(i); }
  const until = now ? Infinity : performance.now() + 2.2;
  for (let i = a; i <= b; i++) { let c = chunks.get(i); if (!c) chunks.set(i, c = new Chunk(i, xs)); if (!c.done) { c.work(until); if (performance.now() > until) return; } }
}
export const groundTop = groundVis;

/* ---------- Crystals ---------- */
let gems = null; const gm = new THREE.Matrix4(), gq = new THREE.Quaternion(), gv = new THREE.Vector3(), gs = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const gemGeo = (() => { const g = new THREE.OctahedronGeometry(.55).scale(.78, 1.25, .78); return withInk(g); })();
const gemMat = toon(0xffffff, 0x8890c8, { glow: .85, spec: 1.5, rim: 1 }), gemInk = ink(.03);
export function buildGems() {
  if (gems) { scene.remove(gems.a, gems.b); gems.a.dispose(); gems.b.dispose(); gems = null; }
  const f = course.flakes; if (!f.length) return;
  const a = new THREE.InstancedMesh(gemGeo, gemMat, f.length), b = new THREE.InstancedMesh(gemGeo, gemInk, f.length), pal = [0xf07a96, 0x5cc8e0, 0xf2b84e, 0x79d6a0].map(h => new THREE.Color(h));
  a.frustumCulled = b.frustumCulled = false; gems = { a, b }; f.forEach((q, i) => { a.setColorAt(i, pal[(i / 6 | 0) % 4]); setGem(i, q, 0, 1); }); scene.add(a, b);
}
export function setGem(i, f, t, s) { if (!gems) return; gm.compose(gv.set(f.x, f.y + Math.sin(t * 3 + i) * .13, f.z), gq.setFromAxisAngle(UP, t * 2 + i), gs.setScalar(s)); gems.a.setMatrixAt(i, gm); gems.b.setMatrixAt(i, gm); }
export function gemsDirty() { if (gems) gems.a.instanceMatrix.needsUpdate = gems.b.instanceMatrix.needsUpdate = true; }
