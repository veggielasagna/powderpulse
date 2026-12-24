// Loose snow, the groove your board leaves, trick streaks and drifting snowfall.
import * as THREE from 'three';
import { scene, camera, sharedUniforms, LIGHT_GLSL, U, quality, view } from './gfx.js';
import { groundH } from './world.js';
const TAU = Math.PI * 2, clamp = (v, a, b) => Math.max(a, Math.min(b, v)); export const rnd = (a, b) => a + Math.random() * (b - a);

/* spray (kind 0: heavy, falls fast) and powder (kind 1: soft, hangs a moment). Kept light so it never hides the rider. */
const N = 1400, pos = new Float32Array(N * 3), dat = new Float32Array(N * 3), vel = new Float32Array(N * 3), life = new Float32Array(N), max = new Float32Array(N), s0 = new Float32Array(N), kind = new Uint8Array(N);
const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aD', new THREE.BufferAttribute(dat, 3));
const scale = { value: 500 };
const pts = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...sharedUniforms(), uScale: scale },
  vertexShader: `attribute vec3 aD; uniform float uScale; varying vec3 vW; varying float vA,vR; void main(){ vW = position; vA = aD.y; vR = aD.z; vec4 m = viewMatrix*vec4(position,1.0); gl_PointSize = min(aD.x*uScale/max(.6,-m.z), 220.0); gl_Position = projectionMatrix*m; }`,
  fragmentShader: `${LIGHT_GLSL} varying vec3 vW; varying float vA,vR; void main(){ vec2 p = gl_PointCoord-.5; float r = length(p)*2.0; float n = texture2D(uNoise, gl_PointCoord*.24+vR).b; float a = smoothstep(1.0,.35, r + (n-.5)*.75)*vA; if(a<.01) discard;
    float lit = smoothstep(-.35,.35, dot(vec2(p.x,-p.y)*2.0, normalize((viewMatrix*vec4(uSun,0.0)).xy+1e-4))) * mix(.35,1.0,shadowAt(vW,vec3(0.0)));
    gl_FragColor = vec4(haze(mix(vec3(.52,.56,.82), vec3(.92,.92,.97)*uSunCol, .45+.55*lit), vW), a); }` }));
pts.frustumCulled = false; pts.renderOrder = 20; scene.add(pts); let at = 0, alive = 0;
export function puff(x, y, z, vx, vy, vz, size, t, k) { const i = at = (at + 1) % N, j = i * 3; pos[j] = x; pos[j + 1] = y; pos[j + 2] = z; vel[j] = vx; vel[j + 1] = vy; vel[j + 2] = vz; life[i] = max[i] = t; s0[i] = size; kind[i] = k; dat[j + 2] = Math.random(); alive = 1; }
export const spray = (x, y, z, vx, vy, vz) => puff(x, y, z, vx, vy, vz, rnd(.16, .34), rnd(.4, .8), 0);
export function pop(P, n, s) { for (let i = 0; i < n * 3; i++) puff(P.x + rnd(-.4, .4), P.y + .1, P.z + rnd(-.4, .4), rnd(-1.6, 1.6), rnd(.8, 2.4), rnd(-1.6, 1.6) + Math.cos(P.heading) * P.speed * .25, s * rnd(.35, .8), rnd(.4, .8), i % 3 ? 0 : 1); }
export function landing(P, hit, skate) {
  if (skate) { for (let i = 0; i < 7; i++) { const a = Math.random() * TAU, s = rnd(1.2, 2.6); puff(P.x + Math.cos(a) * .4, P.y + .04, P.z + Math.sin(a) * .4, Math.cos(a) * s + Math.sin(P.heading) * P.speed * .3, rnd(.4, 1.1), Math.sin(a) * s + Math.cos(P.heading) * P.speed * .3, rnd(.05, .11), rnd(.2, .35), 0); } return; }   // the feet are the show here
  const fx = Math.sin(P.heading) * P.speed, fz = Math.cos(P.heading) * P.speed, k = clamp(hit / 20, .3, 2);
  for (let i = 0, n = Math.round(12 + k * 20); i < n; i++) { const a = Math.random() * TAU, s = rnd(2.5, 5 + hit * .3); puff(P.x + Math.cos(a) * .4, P.y + .1, P.z + Math.sin(a) * .4, Math.cos(a) * s + fx * .4, rnd(1.4, 2.6 + hit * .16), Math.sin(a) * s + fz * .4, rnd(.10, .24), rnd(.35, .7), 0); }
  for (let i = 0; i < 2 + k * 3; i++) { const a = Math.random() * TAU, s = rnd(2, 4 + k * 2); puff(P.x + Math.cos(a) * .7, P.y + .15, P.z + Math.sin(a) * .7, Math.cos(a) * s + fx * .25, rnd(.3, 1.1), Math.sin(a) * s + fz * .25, rnd(.7, 1.2), rnd(.45, .8), 1); }
}
let acc = 0;
export function carve(P, turn, tuck, skate, dt) {
  const fx = Math.sin(P.heading), fz = Math.cos(P.heading), T = Math.abs(turn), v = P.speed; acc += (v * .4 + T * v * 4.5 + (tuck && !skate ? v * .4 : 0)) * (skate ? .3 : 1) * dt; const s = -Math.sign(turn || 1e-4), ox = fz * s, oz = -fx * s;
  while (acc >= 1) { acc--; const o = T * v * rnd(.16, .40), b = rnd(-.75, .55); puff(P.x + fx * b + ox * .16, P.y + .05, P.z + fz * b + oz * .16, ox * o + fx * v * rnd(.35, .6) + rnd(-.4, .4), rnd(.5, 1.3) + T * v * rnd(.05, .15), oz * o + fz * v * rnd(.35, .6) + rnd(-.4, .4), rnd(.09, .24), rnd(.35, .75), 0);
    if (Math.random() < T * .035) puff(P.x - fx * .8 + ox * .6, P.y + .1, P.z - fz * .8 + oz * .6, ox * o * .5 + fx * v * .3, rnd(.3, .8), oz * o * .5 + fz * v * .3, rnd(.5, .9), rnd(.4, .7), 1); }
}
let par = 0;
export function stepSnow(dt) {
  scale.value = view.h * .5 / Math.tan(camera.fov * Math.PI / 360); if (!alive) return; par ^= 1; let n = 0;
  for (let i = 0; i < N; i++) { const j = i * 3; if (life[i] <= 0) { if (dat[j]) { dat[j] = 0; pos[j + 1] = -9999; } continue; } life[i] -= dt; n++; const t = 1 - life[i] / max[i];
    const heavy = !kind[i], drag = Math.exp(-(heavy ? 1.5 : 3) * dt); vel[j + 1] -= (heavy ? 10.5 : 1.2) * dt; vel[j] *= drag; vel[j + 2] *= drag; if (!heavy) vel[j + 1] *= drag;
    dat[j] = s0[i] * (heavy ? 1 + t * .6 : 1 + t * 1.5); dat[j + 1] = heavy ? Math.min(1, (1 - t) * 2.2) : .34 * (1 - t);
    pos[j] += vel[j] * dt; pos[j + 1] += vel[j + 1] * dt; pos[j + 2] += vel[j + 2] * dt;
    if (heavy && (i & 1) === par) { const y = groundH(pos[j], pos[j + 2]) + .03; if (pos[j + 1] < y) { pos[j + 1] = y; vel[j + 1] *= -.12; vel[j] *= .4; vel[j + 2] *= .4; } } }
  g.attributes.position.needsUpdate = g.attributes.aD.needsUpdate = true; alive = n;
}

/* ---------- The groove behind the board ---------- */
const TN = 420, tp = [], tg = new THREE.BufferGeometry(), ta = new Float32Array(TN * 6), tu = new Float32Array(TN * 6); { const idx = []; for (let i = 0; i < TN - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } tg.setIndex(idx); }
tg.setAttribute('position', new THREE.BufferAttribute(ta, 3)); tg.setAttribute('aD', new THREE.BufferAttribute(tu, 3));
const tm = new THREE.Mesh(tg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: sharedUniforms(),
  vertexShader: `attribute vec3 aD; varying vec3 vD,vW; void main(){ vD = aD; vW = position; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.0); }`,
  // cut wall in shade, floor, and a bright lip of pushed-up snow where the sun catches it
  fragmentShader: `${LIGHT_GLSL} varying vec3 vD,vW; void main(){ float x = vD.x, sh = shadowAt(vW,vec3(0.0,1.0,0.0)); float side = sign(vD.z); float cut = smoothstep(.72,.60,abs(x)), wall = smoothstep(.62,.18,abs(x*side-.45)); float lip = smoothstep(.62,.78,abs(x))*smoothstep(1.0,.84,abs(x));
    vec3 c = mix(vec3(.40,.44,.74), vec3(.24,.29,.60), wall); c = mix(c, vec3(.95,.95,1.0)*uSunCol*mix(.4,1.0,sh), lip); float a = max(cut*(.40+.30*wall)*mix(.45,1.0,sh), lip*(x*side<0.0?.75:.28)*mix(.3,1.0,sh)); gl_FragColor = vec4(haze(c,vW), a*vD.y); }` }));
tm.frustumCulled = false; tm.renderOrder = 15; scene.add(tm); let last = null;
export function track(P, on, turn, skate) {
  if (last && Math.hypot(P.x - last.x, P.z - last.z) < .55 && on === !!last.a) { if (tp.length && on) edge(P, turn, skate, true); return; }
  if (!on && !(last && last.a)) return; edge(P, turn, skate, false);
}
const sunSide = P => Math.sign(Math.cos(P.heading) * U.uSun.value.x - Math.sin(P.heading) * U.uSun.value.z) || 1;
function edge(P, turn, skate, replace) {
  const on = P.grounded && !P.grind, p = { x: P.x, z: P.z, nx: Math.cos(P.heading), nz: -Math.sin(P.heading), w: (skate ? .11 : .155) + Math.abs(turn) * .10 + Math.abs(Math.sin(P.spin)) * (skate ? .2 : .55), a: on ? 1 : 0, s: sunSide(P) };
  if (replace) tp[tp.length - 1] = p; else { if (on && last && !last.a) tp.push({ ...p, a: 0 }); tp.push(p); last = p; if (tp.length > TN) tp.splice(0, tp.length - TN); }
  for (let i = 0; i < TN; i++) { const q = tp[Math.min(i, tp.length - 1)], j = i * 6, k = i < tp.length ? q.w : 0; if (replace && i < tp.length - 1) continue; const age = clamp(i / 60, 0, 1);
    for (const s of [0, 1]) { const m = s ? -1 : 1, x = q.x + q.nx * k * m, z = q.z + q.nz * k * m; ta[j + s * 3] = x; ta[j + s * 3 + 1] = groundH(x, z) + .025; ta[j + s * 3 + 2] = z; tu[j + s * 3] = m; tu[j + s * 3 + 1] = q.a * age; tu[j + s * 3 + 2] = q.s; } if (replace) break; }
  tg.attributes.position.needsUpdate = tg.attributes.aD.needsUpdate = true;
}
export function reset() { life.fill(0); alive = 1; acc = 0; tp.length = 0; last = null; ta.fill(0); tu.fill(0); tg.attributes.position.needsUpdate = tg.attributes.aD.needsUpdate = true; streaks.forEach(s => s.reset()); }

/* ---------- Streaks off the nose and tail ---------- */
class Streak {
  constructor(c) { const n = this.n = 28, idx = []; this.h = []; this.p = new Float32Array(n * 6); this.a = new Float32Array(n * 2); for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.g = new THREE.BufferGeometry(); this.g.setIndex(idx); this.g.setAttribute('position', new THREE.BufferAttribute(this.p, 3)); this.g.setAttribute('aA', new THREE.BufferAttribute(this.a, 1)); this.col = { value: new THREE.Color(c).multiplyScalar(1.7) };
    this.m = new THREE.Mesh(this.g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { c: this.col }, vertexShader: `attribute float aA; varying float v; void main(){ v = aA; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.0); }`, fragmentShader: `varying float v; uniform vec3 c; void main(){ gl_FragColor = vec4(c, v*v*.8); }` })); this.m.frustumCulled = false; this.m.renderOrder = 21; scene.add(this.m); }
  push(p, on) { this.h.unshift({ x: p.x, y: p.y, z: p.z, on: on ? 1 : 0 }); if (this.h.length > this.n) this.h.pop(); this.m.visible = this.h.some(q => q.on); if (!this.m.visible) return; const c = camera.position, d = Streak.d, n = Streak.v;
    for (let i = 0; i < this.n; i++) { const a = this.h[Math.min(i, this.h.length - 1)], b = this.h[Math.min(i + 1, this.h.length - 1)]; d.set(a.x - b.x, a.y - b.y, a.z - b.z); n.set(c.x - a.x, c.y - a.y, c.z - a.z).cross(d); const l = n.length() || 1, w = .075 * (1 - i / this.n) / l; this.p.set([a.x + n.x * w, a.y + n.y * w, a.z + n.z * w, a.x - n.x * w, a.y - n.y * w, a.z - n.z * w], i * 6); this.a[i * 2] = this.a[i * 2 + 1] = a.on * (1 - i / this.n); }
    this.g.attributes.position.needsUpdate = this.g.attributes.aA.needsUpdate = true; }
  reset() { this.h.length = 0; this.m.visible = false; }
}
Streak.d = new THREE.Vector3(); Streak.v = new THREE.Vector3();
export const streaks = [new Streak(0xff8f9c), new Streak(0x7fe0f0)];

/* ---------- Snowfall: a few slow flakes in a box that travels with the camera ---------- */
const FN = 700, fa = Float32Array.from({ length: FN * 3 }, Math.random), fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.BufferAttribute(fa, 3));
const fall = new THREE.Points(fg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uScale: scale, uCam: { value: camera.position } },
  vertexShader: `uniform float uTime,uScale; uniform vec3 uCam; varying float vA; void main(){ vec3 B = vec3(46.0,26.0,46.0); vec3 p = position*B; p += vec3(sin(uTime*.5+position.z*40.0)*1.2 - uTime*.6, -uTime*(1.0+position.x*.7), cos(uTime*.4+position.x*40.0)*1.2); p = mod(p-uCam, B)-B*.5+uCam;
    vec4 m = viewMatrix*vec4(p,1.0); float d = -m.z; vA = smoothstep(1.5,5.0,d)*smoothstep(23.0,12.0,d)*.55; gl_PointSize = (.030+position.y*.030)*uScale/max(.5,d); gl_Position = projectionMatrix*m; }`,
  fragmentShader: `varying float vA; void main(){ float r = length(gl_PointCoord-.5)*2.0; gl_FragColor = vec4(1.0,.94,.92, smoothstep(1.0,.2,r)*vA); }` }));
fall.frustumCulled = false; fall.renderOrder = 22; scene.add(fall);
export const setSnowfall = () => fg.setDrawRange(0, quality.snowfall);
