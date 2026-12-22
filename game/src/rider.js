// The rider. Clothes and body are sculpted from smooth blended shapes at start-up, then skinned to a small skeleton,
// so knees, waist and sleeves bend like cloth instead of sliding boxes. Legs are solved to the board; on grabs the hands
// really reach the edge. Space: board along z (nose +z), rider faces +x.
import * as THREE from 'three';
import { scene, toon, ink, withInk, casts, U } from './gfx.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), TAU = Math.PI * 2;
const THIGH = .43, SHIN = .43, UPPER = .33, FORE = .32, ANKLE = .17, STANCE = .29;

/* ---------- Sculpting ---------- */
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
const smax = (a, b, k) => -smin(-a, -b, k);
const cone = (p, a, b, r1, r2) => { const bx = b.x - a.x, by = b.y - a.y, bz = b.z - a.z, px = p.x - a.x, py = p.y - a.y, pz = p.z - a.z, t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1); return Math.hypot(px - bx * t, py - by * t, pz - bz * t) - (r1 + (r2 - r1) * t); };
const egg = (p, c, r) => { const x = (p.x - c.x) / r.x, y = (p.y - c.y) / r.y, z = (p.z - c.z) / r.z, k = Math.hypot(x, y, z); return (k - 1) * Math.min(r.x, r.y, r.z) * (k > 1 ? 1 : 1); };
const rbox = (p, c, h, r) => { const x = Math.abs(p.x - c.x) - h.x + r, y = Math.abs(p.y - c.y) - h.y + r, z = Math.abs(p.z - c.z) - h.z + r; return Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0) - r; };
function sculpt(f, lo, hi, s) {      // surface nets
  const nx = Math.ceil((hi.x - lo.x) / s) + 1, ny = Math.ceil((hi.y - lo.y) / s) + 1, nz = Math.ceil((hi.z - lo.z) / s) + 1, d = new Float32Array(nx * ny * nz), id = new Int32Array(nx * ny * nz).fill(-1), p = V(), pos = [], idx = [];
  const I = (x, y, z) => (z * ny + y) * nx + x;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) d[I(x, y, z)] = f(p.set(lo.x + x * s, lo.y + y * s, lo.z + z * s));
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const c = []; let m = 0; for (let i = 0; i < 8; i++) { c[i] = d[I(x + (i & 1), y + (i >> 1 & 1), z + (i >> 2))]; if (c[i] < 0) m++; } if (!m || m === 8) continue;
    let n = 0, a = 0, b = 0, e = 0; for (const [i, j] of E) if ((c[i] < 0) !== (c[j] < 0)) { const t = c[i] / (c[i] - c[j]); n++; a += (i & 1) + ((j & 1) - (i & 1)) * t; b += (i >> 1 & 1) + ((j >> 1 & 1) - (i >> 1 & 1)) * t; e += (i >> 2) + ((j >> 2) - (i >> 2)) * t; }
    id[I(x, y, z)] = pos.length / 3; pos.push(lo.x + (x + a / n) * s, lo.y + (y + b / n) * s, lo.z + (z + e / n) * s);
  }
  const quad = (a, b, c, e, flip) => flip ? idx.push(a, c, b, b, c, e) : idx.push(a, b, c, b, e, c);
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) { const a = d[I(x, y, z)] < 0;
    if (a !== d[I(x + 1, y, z)] < 0) quad(id[I(x, y - 1, z - 1)], id[I(x, y, z - 1)], id[I(x, y - 1, z)], id[I(x, y, z)], !a);
    if (a !== d[I(x, y + 1, z)] < 0) quad(id[I(x - 1, y, z - 1)], id[I(x - 1, y, z)], id[I(x, y, z - 1)], id[I(x, y, z)], !a);
    if (a !== d[I(x, y, z + 1)] < 0) quad(id[I(x - 1, y - 1, z)], id[I(x, y - 1, z)], id[I(x - 1, y, z)], id[I(x, y, z)], !a); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const nor = new Float32Array(pos.length), e = .006; for (let i = 0; i < pos.length; i += 3) { p.set(pos[i], pos[i + 1], pos[i + 2]); const q = (x, y, z) => f(p.set(pos[i] + x, pos[i + 1] + y, pos[i + 2] + z)); const a = q(e, 0, 0) - q(-e, 0, 0), b = q(0, e, 0) - q(0, -e, 0), c = q(0, 0, e) - q(0, 0, -e), l = Math.hypot(a, b, c) || 1; nor.set([a / l, b / l, c / l], i); }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('aS', new THREE.BufferAttribute(nor.slice(), 3)); return g;
}

/* ---------- Skeleton ---------- */
export const root = new THREE.Group(), spinG = new THREE.Group(), flipG = new THREE.Group(), model = new THREE.Group();
root.rotation.order = 'YXZ'; scene.add(root); root.add(spinG); spinG.add(flipG); flipG.position.y = .95; flipG.add(model); model.position.y = -.95;
const O = (parent, x = 0, y = 0, z = 0, order) => { const o = new THREE.Object3D(); o.position.set(x, y, z); if (order) o.rotation.order = order; parent.add(o); return o; };
const board = O(model), feet = O(model), hips = O(model, 0, 1, 0), waist = O(hips, 0, .07, 0, 'YZX'), neck = O(waist, .025, .565, 0, 'YZX');
const sh = {}, el = {}, thigh = {}, shin = {};
for (const s of [1, -1]) { sh[s] = O(waist, 0, .475, s * .215); el[s] = O(sh[s], 0, -UPPER, 0); thigh[s] = O(model); shin[s] = O(model); }
export const tips = [O(board, 0, .06, .85), O(board, 0, .06, -.85)], scarfAt = O(neck, -.09, .0, 0);

const _x = V(), _y = V(), _z = V(), _m = new THREE.Matrix4();
/* aim a bone (its -y axis) along dir, with its x axis leaning toward 'face' */
function aim(o, dir, face) { _y.copy(dir).negate().normalize(); _x.copy(face).addScaledVector(_y, -face.dot(_y)).normalize(); _z.crossVectors(_x, _y); o.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z)); }
const hipP = V(), foot = V(), d = V(), knee = V(), kneeDir = V();
function legs(hipY, lift, twist) {
  for (const s of [1, -1]) {
    hipP.set(Math.sin(twist * .25) * s * .10, hipY - .02, Math.cos(twist * .25) * s * .105); foot.set(.015, ANKLE + lift, s * STANCE);
    d.subVectors(foot, hipP); const L = clamp(d.length(), .12, THIGH + SHIN - .003); d.normalize();
    kneeDir.set(1, .1, s * .42); kneeDir.addScaledVector(d, -kneeDir.dot(d)).normalize();
    const a = Math.acos(clamp((THIGH * THIGH + L * L - SHIN * SHIN) / (2 * THIGH * L), -1, 1));
    knee.copy(hipP).addScaledVector(d, Math.cos(a) * THIGH).addScaledVector(kneeDir, Math.sin(a) * THIGH);
    thigh[s].position.copy(hipP); aim(thigh[s], _z.subVectors(knee, hipP).clone(), kneeDir); shin[s].position.copy(knee); aim(shin[s], foot.clone().sub(knee), kneeDir);
  }
}
/* reach a point (model space) with a hand, blended by w over the free pose */
const qa = new THREE.Quaternion(), t = V(), pole = V(), up = V(), face = V();
function reach(s, target, w) {
  if (w < .01) return; const S = sh[s], E = el[s]; waist.updateWorldMatrix(true, false); t.copy(target); model.localToWorld(t); waist.worldToLocal(t); t.sub(S.position);
  const L = clamp(t.length(), .16, UPPER + FORE + .05 - .002), F = FORE + .05; t.normalize(); pole.set(-.55, .1, s * .85); pole.addScaledVector(t, -pole.dot(t)).normalize();
  const a = Math.acos(clamp((UPPER * UPPER + L * L - F * F) / (2 * UPPER * L), -1, 1)), b = Math.acos(clamp((UPPER * UPPER + F * F - L * L) / (2 * UPPER * F), -1, 1));
  up.copy(t).multiplyScalar(Math.cos(a)).addScaledVector(pole, Math.sin(a)); face.copy(pole).negate(); qa.copy(S.quaternion); aim(S, up.clone(), face.clone()); const e = E.rotation.z;
  S.quaternion.copy(qa.slerp(S.quaternion, w)); E.rotation.z = e + (Math.PI - b - e) * w;
}
/* pose: h knee height, bend, twist, look, tilt, tz, tx, arms[2]{r,s,e}, lift, boardRot[y,z], grab{hand,target,w}, ls */
export function applyPose(p) {
  const h = clamp(p.h * 1.22, .27, .835), hy = ANKLE + p.lift + h, back = -(.84 - h) * .16;
  board.position.y = p.lift * p.boardLift; board.rotation.set(0, p.boardY, p.boardZ); feet.position.y = p.lift;
  hips.position.set(back + .02, hy, 0); hips.rotation.y = p.twist * .25; waist.rotation.set(p.tilt, p.twist * .75, -p.bend); neck.rotation.set(0, p.look - p.twist, p.bend * .72 + p.nod);
  legs(hy, p.lift, p.twist);
  for (const s of [1, -1]) { const a = p.arms[s === p.ls ? 0 : 1]; sh[s].rotation.set(-s * a.r, 0, a.s); el[s].rotation.set(0, 0, a.e); }
  model.rotation.z = p.tz; model.rotation.x = p.tx;
  if (p.grabW > .01) reach(p.grabHand * p.ls, p.grabAt, p.grabW);
}

/* ---------- Clothes ---------- */
const mats = {};
const inkM = ink(.0075);
const skinned = [];
function build() {
  // rest pose: legs a little apart, arms held away from the body so nothing fuses
  applyPose({ h: .68, bend: 0, twist: 0, look: 0, tilt: 0, tz: 0, tx: 0, lift: 0, boardLift: 1, boardY: 0, boardZ: 0, nod: 0, ls: 1, grabW: 0, arms: [{ r: .62, s: .05, e: .22 }, { r: .62, s: .05, e: .22 }] });
  root.updateMatrixWorld(true);
  const at = (o, x = 0, y = 0, z = 0) => model.worldToLocal(o.localToWorld(V(x, y, z)));
  const H = at(hips), W0 = at(waist), N = at(neck), J = {}; for (const s of [1, -1]) J[s] = { hip: at(thigh[s]), knee: at(shin[s]), ank: at(shin[s], 0, -SHIN, 0), sh: at(sh[s]), el: at(el[s]), wr: at(el[s], 0, -FORE, 0) };
  const bones = [hips, waist, neck, thigh[1], shin[1], thigh[-1], shin[-1], sh[1], el[1], sh[-1], el[-1], feet, board];
  const seg = [[H, V(H.x, H.y - .06, H.z)], [V(W0.x, W0.y + .10, 0), V(N.x, N.y - .06, 0)], [N, V(N.x, N.y + .3, 0)], [J[1].hip, J[1].knee], [J[1].knee, J[1].ank], [J[-1].hip, J[-1].knee], [J[-1].knee, J[-1].ank], [J[1].sh, J[1].el], [J[1].el, J[1].wr], [J[-1].sh, J[-1].el], [J[-1].el, J[-1].wr]];
  const inv = bones.map(b => new THREE.Matrix4().copy(b.matrixWorld).invert()), skel = new THREE.Skeleton(bones, inv);
  const p = V();
  const dress = (geo, mat, use, power = 5) => {        // weights fall off with distance to each bone's own stretch
    const n = geo.attributes.position.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { p.fromBufferAttribute(geo.attributes.position, i); const w = use.map(b => seg[b] ? [b, 1 / Math.pow(Math.max(cone(p, seg[b][0], seg[b][1], 0, 0), 0) + .02, power)] : [b, 1]).sort((a, b) => b[1] - a[1]).slice(0, 4), T = w.reduce((a, b) => a + b[1], 0); w.forEach(([b, v], k) => { si[i * 4 + k] = b; sw[i * 4 + k] = v / T; }); }
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4)); withInk(geo);
    const out = [new THREE.SkinnedMesh(geo, mat), new THREE.SkinnedMesh(geo, inkM)]; casts(out[0]);
    for (const m of out) { m.frustumCulled = false; model.add(m); m.updateMatrixWorld(true); m.bind(skel, m.matrixWorld); skinned.push(m); } return out;
  };
  const both = (f) => (q) => { let v = 9; for (const s of [1, -1]) v = smin(v, f(q, s), .05); return v; };
  const wob = (q, f, a) => Math.sin(q.y * f + q.z * 9) * Math.sin(q.x * 23 + q.y * 7) * a;
  // baggy pants: loose over the thigh, stacked over the boot
  const pants = q => { let v = egg(q, V(H.x, H.y - .01, 0), V(.165, .15, .205)); for (const s of [1, -1]) { const j = J[s]; let l = cone(q, j.hip, j.knee, .128, .112); l = smin(l, cone(q, j.knee, V(j.ank.x, j.ank.y + .01, j.ank.z), .110, .128), .05); l += wob(q, 46, .006); l = smax(l, j.ank.y - .035 - q.y, .02); v = smin(v, l, .06); } return v; };
  mats.pants = toon(0x5a4f86, 0x251f49, { rim: .75, garment: true, split: -9, soft: .05 });
  dress(sculpt(pants, V(-.3, .08, -.52), V(.36, 1.2, .52), .021), mats.pants, [0, 3, 4, 5, 6]);
  // puffer jacket: chest, waist, dropped hem, sleeves with cuffs, collar
  const jacket = q => { let v = egg(q, V(.0, W0.y + .36, 0), V(.178, .24, .245)); v = smin(v, egg(q, V(.01, W0.y + .12, 0), V(.182, .23, .215)), .10); v = smin(v, rbox(q, V(.0, W0.y - .06, 0), V(.185, .10, .215), .09), .07);
    for (const s of [1, -1]) { const j = J[s]; let a = cone(q, j.sh, j.el, .104, .086); a = smin(a, cone(q, j.el, j.wr, .088, .074), .04); a = smin(a, cone(q, V().lerpVectors(j.el, j.wr, .90), j.wr, .080, .080), .015); a += wob(q, 40, .004); v = smin(v, a, .075); }
    v = smin(v, Math.max(Math.hypot(q.x - N.x, q.z) - .115, Math.abs(q.y - N.y + .01) - .075), .05); v = smax(v, W0.y - .15 - q.y, .02); return v; };
  mats.jacket = toon(0x37a0ae, 0x14456e, { rim: .85, garment: true, color2: 0xf1ead9, shade2: 0x7470a0, split: W0.y + .27, baffle: 11.5, soft: .05 });
  dress(sculpt(jacket, V(-.36, W0.y - .22, -.82), V(.44, N.y + .14, .82), .0195), mats.jacket, [0, 1, 7, 8, 9, 10], 5);
  // head: face, buff, goggles, beanie (hood up in the street)
  const hc = V(N.x + .015, N.y + .185, 0);
  mats.skin = toon(0xe8b08c, 0x8c5068, { rim: .5 }); mats.buff = toon(0xf0b04c, 0x8a4a48, { rim: .6 }); mats.beanie = toon(0xe0607c, 0x6e2450, { rim: .8, garment: true, split: -9, soft: .05 }); mats.pom = toon(0xfff4e6, 0x8d86b4, { rim: .8 }); mats.frame = toon(0xf4f1ff, 0x7d7cb0, { rim: .5 }); mats.lens = toon(0xffffff, 0xffffff, { lens: true }); mats.strap = toon(0x2b2f55, 0x11142e, { rim: .4 });
  const lo = V(-.3, N.y - .12, -.3), hi = V(.36, N.y + .56, .3), rad = q => Math.hypot(q.x - hc.x, q.z);
  dress(sculpt(q => smin(egg(q, hc, V(.128, .165, .118)), egg(q, V(hc.x + .125, hc.y - .035, 0), V(.030, .034, .024)), .03), lo, hi, .017), mats.skin, [2]);
  dress(sculpt(q => smax(smin(egg(q, V(hc.x + .008, hc.y - .055, 0), V(.142, .150, .130)), cone(q, V(N.x, N.y - .06, 0), V(N.x, N.y + .06, 0), .105, .10), .05), q.y - (hc.y - .062), .015), lo, hi, .017), mats.buff, [1, 2], 3);
  const bean = q => { const r = egg(q, V(hc.x - .018, hc.y + .045, 0), V(.156, .170, .147)); const cuff = smax(egg(q, V(hc.x - .012, hc.y + .035, 0), V(.170, .165, .160)), Math.abs(q.y - hc.y - .095) - .036, .014); return smax(smin(r - Math.cos(Math.atan2(q.z, q.x - hc.x) * 22) * .0025, cuff, .012), hc.y + .055 - q.y, .012); };
  const beanie = [...dress(sculpt(bean, lo, hi, .0155), mats.beanie, [2]), ...dress(sculpt(q => egg(q, V(hc.x - .045, hc.y + .245, 0), V(.056, .056, .056)) + Math.sin(q.x * 90) * Math.sin(q.y * 90) * Math.sin(q.z * 90) * .010, lo, hi, .014), mats.pom, [2])];
  const band = (r, y0, h2) => q => smax(Math.abs(egg(q, V(hc.x + .006, hc.y, 0), V(.128 + r, .20, .118 + r))) - .012, Math.abs(q.y - hc.y - y0) - h2, .01);
  dress(sculpt(q => smax(band(.016, .030, .020)(q), q.x - hc.x - .06, .01), lo, hi, .0125), mats.strap, [2]);
  const gog = (r, h2, w) => q => { const x = q.x - hc.x, a = Math.abs(Math.atan2(q.z, x)); return smax(smax(egg(q, V(hc.x + .018, hc.y + .02, 0), V(.128 + r, .17, .120 + r)), Math.abs(q.y - hc.y - .028) - h2 + a * a * .012, .014), (a - w) * .13, .012); };
  dress(sculpt(gog(.030, .056, 1.12), lo, hi, .0125), mats.frame, [2]); dress(sculpt(gog(.040, .042, .98), lo, hi, .0125), mats.lens, [2])[1].visible = false;
  mats.hood = toon(0x5b628c, 0x232650, { rim: .8, soft: .05 });
  const hood = dress(sculpt(q => { let v = smin(egg(q, V(hc.x - .035, hc.y + .02, 0), V(.195, .225, .180)), egg(q, V(N.x - .04, N.y - .01, 0), V(.165, .10, .175)), .07); return smax(v, -egg(q, V(hc.x + .13, hc.y - .01, 0), V(.175, .180, .128)), .02); }, V(-.36, N.y - .16, -.32), V(.36, N.y + .56, .32), .017), mats.hood, [1, 2], 3);
  // gloves and boots
  mats.glove = toon(0x2e3158, 0x12142f, { rim: .7, garment: true, split: -9 });
  for (const s of [1, -1]) { const j = J[s], dir = V().subVectors(j.wr, j.el).normalize(), a = V().copy(j.wr).addScaledVector(dir, .02), b = V().copy(j.wr).addScaledVector(dir, .115), th = V().copy(a).add(V(.075, .0, 0)).addScaledVector(dir, .045);
    dress(sculpt(q => smin(smin(cone(q, a, b, .058, .050), cone(q, a, th, .026, .023), .02), cone(q, V().copy(j.wr).addScaledVector(dir, -.03), a, .070, .060), .015), V(-.2, a.y - .2, s > 0 ? a.z - .2 : a.z - .22), V(.24, a.y + .15, s > 0 ? a.z + .22 : a.z + .2), .015), mats.glove, [s > 0 ? 8 : 10]); }
  mats.boot = toon(0xe9e4f2, 0x7470a4, { rim: .6 }); mats.bind = toon(0x2b2f55, 0x11142e, { rim: .6 });
  dress(sculpt(both((q, s) => { const z = s * STANCE; let v = rbox(q, V(.035, .115, z), V(.155, .055, .062), .045); v = smin(v, cone(q, V(-.03, .12, z), V(-.012, .27, z), .070, .076), .05); v = smin(v, egg(q, V(.13, .115, z), V(.07, .052, .062)), .03); return Math.max(v, .062 - q.y); }), V(-.22, .03, -.45), V(.30, .40, .45), .0165), mats.boot, [11]);
  const strapB = dress(sculpt(both((q, s) => { const z = s * STANCE; let v = Math.max(rbox(q, V(-.105, .20, z), V(.018, .135, .066), .016), -9); v = Math.min(v, rbox(q, V(.02, .075, z), V(.165, .020, .082), .015)); for (const [x, y] of [[.115, .125], [.02, .185]]) v = Math.min(v, Math.max(Math.abs(Math.hypot((q.y - y + .05) * 1.0, (q.z - z) * .85) - .098) - .011, Math.abs(q.x - x) - .024, .08 - q.y)); return v; }), V(-.22, .03, -.45), V(.30, .40, .45), .0135), mats.bind, [11]);

  /* boards */
  const plank = (len, wMid, wTip, rocker, thick, tail) => {      // sidecut, camber, rockered tips; uv along the deck
    const n = 48, pos = [], uv = [], idx = [], L = len / 2, prof = z => { const k = Math.abs(z) / L, e = L - Math.abs(z), r = wTip; let w = wMid + (wTip - wMid) * Math.min(1, k * k * 1.35); if (e < r) w *= Math.sqrt(Math.max(0, 1 - Math.pow(1 - e / r, 2.3))); return Math.max(w, .001); }, lift2 = z => { const k = Math.max(0, Math.abs(z) / L - tail) / (1 - tail); return .045 + k * k * rocker; };
    const strip = (fn) => { const b = pos.length / 3; for (let i = 0; i <= n; i++) { const z = -L + len * i / n; for (const [x, y, u] of fn(z)) { pos.push(x, y, z); uv.push(u, i / n); } } const m = fn(0).length; for (let i = 0; i < n; i++) for (let j = 0; j < m - 1; j++) { const a = b + i * m + j; idx.push(a, a + m, a + 1, a + 1, a + m, a + m + 1); } };
    strip(z => { const w = prof(z), y = lift2(z) + thick; return [[w, y, .5], [w * .5, y + .002, .375], [0, y + .003, .25], [-w * .5, y + .002, .125], [-w, y, 0]].reverse(); });
    strip(z => { const w = prof(z), y = lift2(z); return [[w, y, 1], [0, y, .75], [-w, y, .5]]; });
    strip(z => { const w = prof(z), y = lift2(z); return [[w, y + thick, .5], [w, y, .5]]; }); strip(z => { const w = prof(z), y = lift2(z); return [[-w, y, .5], [-w, y + thick, .5]]; });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
  };
  const art = (fn) => { const c = document.createElement('canvas'); c.width = 256; c.height = 1024; fn(c.getContext('2d'), 256, 1024); const x = new THREE.CanvasTexture(c); x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = 8; return x; };
  const wave = (g, x0, w, cols) => { g.save(); g.beginPath(); g.rect(x0, 0, w, 1024); g.clip(); cols.forEach((c, i) => { g.fillStyle = c; g.beginPath(); const y = i * 1024 / cols.length; g.moveTo(x0, y); for (let x = 0; x <= w; x += 4) g.lineTo(x0 + x, y + Math.sin(x / w * 6.28 + i) * 46 + Math.sin(x / w * 12.6 + i * 2) * 14); g.lineTo(x0 + w, 1100); g.lineTo(x0, 1100); g.fill(); }); g.restore(); };
  const deckArt = art((g, w, h) => { wave(g, 0, 128, ['#ffd08a', '#ff9a76', '#e8607e', '#8f4a9a', '#3b3f8f', '#2b8fa8', '#8fe0d8']); g.fillStyle = '#fff6ea'; g.beginPath(); g.arc(64, 512, 30, 0, 7); g.fill(); wave(g, 128, 128, ['#2b2f6b', '#4a3f94', '#d8567a', '#ff9a66', '#ffd58a', '#ff9a66', '#d8567a', '#4a3f94', '#2b2f6b']);
    g.save(); g.translate(192, 512); g.rotate(Math.PI / 2); g.fillStyle = '#fff6ea'; g.font = '600 92px "Chakra Petch",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('PULSE', 0, 6); g.restore(); });
  const gripArt = art((g) => { g.fillStyle = '#23263f'; g.fillRect(0, 0, 128, 1024); g.fillStyle = '#e8607e'; g.fillRect(0, 470, 128, 26); g.fillStyle = '#5cc8e0'; g.fillRect(0, 508, 128, 12); wave(g, 128, 128, ['#c98a58', '#ffd08a', '#5cc8e0', '#ffd08a', '#c98a58']); });
  const rigid = (g, m, parent) => { withInk(g); const a = casts(new THREE.Mesh(g, m)), b = new THREE.Mesh(g, inkM); a.frustumCulled = b.frustumCulled = false; const o = new THREE.Group(); o.add(a, b); parent.add(o); return o; };
  mats.deck = toon(0xffffff, 0x5d5a90, { map: deckArt, rim: .3, spec: .35 }); mats.grip = toon(0xffffff, 0x5d5a90, { map: gripArt, rim: .4 });
  const snowboard = rigid(plank(1.62, .125, .148, .10, .020, .72), mats.deck, board), skate = rigid(plank(1.0, .112, .118, .085, .022, .60), mats.grip, board);
  const outfit = on => { snowboard.visible = !on; skate.visible = on; beanie.forEach(m => m.visible = !on); hood.forEach(m => m.visible = on); strapB.forEach(m => m.visible = !on); scarf.visible = !on;
    const c = (m, a, b, a2, b2) => { const u = m.uniforms; u.uColor.value.set(a); u.uShade.value.set(b); u.uColor2.value.set(a2 ?? a); u.uShade2.value.set(b2 ?? b); };
    if (on) { c(mats.jacket, 0x5b628c, 0x232650, 0x5b628c, 0x232650); mats.jacket.uniforms.uSplit.value.y = 0; c(mats.pants, 0x7f9ad0, 0x32447f); c(mats.boot, 0xf2e6d8, 0x7a6a94); c(mats.glove, 0xe8b08c, 0x8c5068); }
    else { c(mats.jacket, 0x37a0ae, 0x14456e, 0xf1ead9, 0x7470a0); mats.jacket.uniforms.uSplit.value.y = 11.5; c(mats.pants, 0x5a4f86, 0x251f49); c(mats.boot, 0xe9e4f2, 0x7470a4); c(mats.glove, 0x2e3158, 0x12142f); } };
  return outfit;
}

/* ---------- Scarf: a strip of cloth that trails in the wind ---------- */
const SN = 11, scarfPts = Array.from({ length: SN }, () => V());
const scarfGeo = new THREE.BufferGeometry(); { const idx = []; for (let i = 0; i < SN - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } scarfGeo.setIndex(idx); for (const k of ['position', 'normal']) scarfGeo.setAttribute(k, new THREE.BufferAttribute(new Float32Array(SN * 6), 3)); }
export const scarf = casts(new THREE.Mesh(scarfGeo, toon(0xf0b04c, 0x8a4a48, { side: THREE.DoubleSide, rim: .7, soft: .05 }))); scarf.frustumCulled = false; scene.add(scarf);
const w0 = V(), dv = V(), wv = V();
export function moveScarf(dt, P, show) {
  scarf.visible = show; if (!show) return; scarfAt.getWorldPosition(w0); const p = scarfPts, seg = .115, T = U.uTime.value; if (p[0].distanceToSquared(w0) > 36) p.forEach((q, i) => q.set(w0.x, w0.y - .02 * i, w0.z - seg * i)); p[0].copy(w0);
  const vx = Math.sin(P.heading) * P.speed, vz = Math.cos(P.heading) * P.speed;
  for (let i = 1; i < SN; i++) { const q = p[i]; q.x -= vx * dt * .45; q.z -= vz * dt * .45; q.y -= (1.1 + (P.grounded ? 0 : P.vy * .06)) * dt; const f = Math.min(1, P.speed / 14); q.y += Math.sin(T * 15 - i * .95) * .010 * i * .25 * f; q.x += Math.cos(T * 11 - i * .8) * .008 * i * .25 * f; dv.subVectors(q, p[i - 1]); q.copy(p[i - 1]).addScaledVector(dv, seg / (dv.length() || 1)); }
  const a = scarfGeo.attributes.position.array, n = scarfGeo.attributes.normal.array;
  for (let i = 0; i < SN; i++) { dv.subVectors(p[Math.min(i + 1, SN - 1)], p[Math.max(i - 1, 0)]).normalize(); wv.set(-dv.z, 0, dv.x).normalize().multiplyScalar(.055 + i * .0035); wv.y = Math.sin(T * 9 - i * .7) * .02; dv.cross(wv).normalize(); if (dv.y < 0) dv.negate();
    a.set([p[i].x + wv.x, p[i].y + wv.y, p[i].z + wv.z, p[i].x - wv.x, p[i].y - wv.y, p[i].z - wv.z], i * 6); n.set([dv.x, dv.y, dv.z, dv.x, dv.y, dv.z], i * 6); }
  scarfGeo.attributes.position.needsUpdate = scarfGeo.attributes.normal.needsUpdate = true;
}
export const resetScarf = () => scarfPts[0].set(1e6, 0, 0);
export const setOutfit = build();
