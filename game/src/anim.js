// How the rider moves. Every joint is a spring with its own speed, so motion travels through the body the way it does in
// a person: the eyes lead, the board and hips follow, then the back, the shoulders, and the hands arrive last. The springs
// are also pushed by what the ride does to the body (bumps, carving force, landings), not only by poses.
import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, k) => a + (b - a) * k, TAU = Math.PI * 2;
const ease = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const wrap = a => a - TAU * Math.round(a / TAU);
/* slow wandering, never repeating visibly: -1..1 */
const drift = (t, s) => Math.sin(t + s) * .5 + Math.sin(t * 1.93 + s * 2.1) * .3 + Math.sin(t * 3.17 + s * 4.7) * .2;

/* spring channels: hz = how fast it answers, z = damping (1 = no overshoot) */
const ch = {}, C = (n, hz, z, x = 0) => ch[n] = { x, v: 0, w: hz * TAU, z };
C('h', 2.1, .52, .53); C('hx', 2.4, .72); C('hz', 2.1, .7); C('hipX', 2.6, .7); C('hipY', 2.7, .75);
C('bend', 2.1, .62, .15); C('bendC', 1.75, .55, .15); C('twist', 2.2, .66); C('twistC', 1.7, .56); C('tilt', 2.0, .6); C('tiltC', 1.6, .52);
C('look', 2.9, .85, -1.1); C('nod', 2.3, .55); C('cock', 1.7, .7);
C('edge', 4.2, .75); C('yaw', 1.7, .7); C('boardP', 4.6, .6); C('up', 5, .9); C('kneeZ', 2.6, .7); C('kneeOut', 2, .8); C('tz', 1.9, .75); C('tx', 2.0, .75);
const arm = (r, s, e) => { const o = {}; for (const [k, hz, z, x] of [['r', 1.75, .50, r], ['s', 1.6, .48, s], ['e', 2.0, .55, e], ['w', 2.3, .38, .2], ['u', 2.4, .6, 0]]) o[k] = { x, v: 0, w: hz * TAU, z }; return o; };
const arms = [arm(.7, .3, .7), arm(.6, -.1, .6)];
const T = {}, A = [{}, {}];                                  // this frame's targets
const out = { arms: [{}, {}], step: { s: 1, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, w: 0 } };
/* the ride code nudges the legs through this (landings, pops) */
export const pose = { get hv() { return ch.h.v; }, set hv(v) { ch.h.v = v; } };

let t = 0, lastLs = 1, wasAir = false, lastVy = 0, lastHead = 0, lastSpinV = 0, steer = 0, ay = 0, airV = 0, wobble = 0, glance = 0, glanceT = 5, glanceTo = 0, gw = 0, gn = 'indy', gl = 1, liftX = 0, byX = 0, bzX = 0, stepU = 0, stroke = false, rest = 0, landT = 9, load = 0, shifty = 0;
export const stumble = () => { wobble = 1; };
export function resetAnim() { for (const c of [...Object.values(ch), ...arms.flatMap(a => Object.values(a))]) c.v = 0; wasAir = false; lastVy = 0; steer = 0; wobble = 0; gw = 0; out.step.w = 0; landT = 9; }

const at3 = (x, y, z) => ({ 1: new THREE.Vector3(x, y, z), [-1]: new THREE.Vector3(x, y, -z) });
/* which hand goes where on the board (riding regular = 1 / switch = -1) */
const GRAB_AT = { indy: { hand: -1, at: at3(.14, .10, -.02) }, method: { hand: 1, at: at3(-.15, .10, .05) }, tail: { hand: -1, at: at3(0, .13, -.72) }, nose: { hand: 1, at: at3(0, .13, .72) } };
const put = (i, r, s, e, w = .2, u = 0) => { const a = A[i]; a.r = r; a.s = s; a.e = e; a.w = w; a.u = u; };
const swing = (i, r, s, e) => { const a = A[i]; a.r += r; a.s += s; a.e += e; };

/* S: { P, state, input, skate, groundH, timeToLand, course, crashLeft, getsUp } */
export function animate(dt, S) {
  const { P, state, input, skate } = S; t += dt; landT += dt;
  const c = Math.cos(P.spin), ls = c >= 0 ? 1 : -1, crash = state === 'crash', grind = !crash && P.grind, air = !P.grounded && !crash && !grind;
  // in a spin the leading hand becomes the trailing hand: hand over the motion too, so no arm ever jumps
  if (ls !== lastLs) { arms.reverse(); lastLs = ls; }
  const spd = clamp(P.speed / 30, 0, 1), turn = air || grind || crash ? 0 : input.turn;
  steer = mix(steer, turn, 1 - Math.exp(-dt * 7));

  // what the ride does to the body
  const vy = P.vy, headV = wrap(P.heading - lastHead) / dt, spinA = clamp((P.spinVel - lastSpinV) / dt, -60, 60);
  const bump = !air && !wasAir && !crash ? clamp((vy - lastVy) / dt, -90, 90) : 0; ay = mix(ay, bump, 1 - Math.exp(-dt * 22));
  const side = clamp(P.speed * headV, -40, 40) * (air || crash ? 0 : 1); lastVy = vy; lastHead = P.heading; lastSpinV = P.spinVel;

  // start from a loose, asymmetric stance and build on it
  const edge = steer * c, toe = Math.max(edge, 0), heel = Math.max(-edge, 0), deep = Math.abs(steer) * (.4 + spd * .8);
  Object.assign(T, { h: .53, hx: 0, hz: 0, hipX: 0, hipY: -.10 * ls, bend: .16, bendC: .14, twist: -.12 * ls, twistC: -.12 * ls, tilt: 0, tiltC: 0, look: 0, nod: 0, cock: 0, edge: 0, yaw: 0, boardP: 0, up: 0, kneeZ: 0, kneeOut: 0, tz: 0, tx: 0 });
  // eyes stay on where you're going and whip around when the neck runs out, like spotting a spin
  T.look = clamp(wrap(-Math.PI / 2 - P.spin), -1.3, 1.3) * .86;
  let lift = 0, by = 0, bz = 0, step = 0, loose = 1;

  if (crash) {
    // limp: the body curls over whichever way it's rolling, arms are thrown by the tumble, then it gathers itself and gets up
    const up = S.getsUp ? ease(1 - S.crashLeft / .5) : 0, r = clamp(Math.hypot(P.tumble.x, P.tumble.z) / 9, 0, 1), q = t * 5.2;
    loose = mix(.55, 1, up);
    T.h = mix(.40 + drift(q * .8, 2) * .14, .30, up); T.bend = mix(.42 + drift(q, 1) * .34, .55, up); T.bendC = mix(.30 + drift(q, 5) * .30, .30, up);
    T.twist = drift(q * .9, 3) * .4 * (1 - up); T.twistC = drift(q * .8, 7) * .5 * (1 - up); T.tilt = drift(q * .7, 4) * .3 * (1 - up); T.look *= up; T.nod = mix(.25 + drift(q, 9) * .3, .1, up); T.kneeZ = drift(q, 6) * .4 * (1 - up);
    put(0, mix(1.1 + drift(q, 11) * .9 * (.5 + r), .5, up), mix(.3 + drift(q * .9, 13) * 1.2, 1.0, up), mix(.7 + drift(q, 17) * .6, .5, up), .3); put(1, mix(1.0 + drift(q, 19) * .9 * (.5 + r), .5, up), mix(.2 + drift(q * .9, 23) * 1.2, .9, up), mix(.7 + drift(q, 29) * .6, .4, up), .3);
  } else if (grind) {
    // on a rail: knees soft, hips slide one way while the shoulders go the other, arms fight for balance
    const b = P.bal, bv = clamp(P.balV, -2, 2), sl = grind.slide ? 1 : 0;
    T.h = .43 + drift(t * 2.1, 1) * .02 - Math.abs(b) * .05; T.bend = .22; T.bendC = .16; T.twist = (sl ? -.3 : -.12) * ls; T.twistC = (sl ? -.35 : -.18) * ls; T.nod = .16;
    if (sl) { T.tilt = b * .34; T.tiltC = -b * .20; T.hz = b * .10; } else { T.tz = b * .30 * c; T.hx = b * .11 * c; T.bendC += b * .24 * c; }
    put(0, 1.42 + b * .75 + bv * .25 + drift(t * 3.1, 3) * .10, .30 + drift(t * 2.3, 5) * .14, .38, .1, .5); put(1, 1.34 - b * .75 - bv * .25 + drift(t * 2.7, 8) * .10, .02 + drift(t * 2.5, 9) * .14, .34, .1, .5);
  } else if (air) {
    airV = vy; const g = P.grab, sp = clamp(P.spinVel / 7, -1, 1), sa = Math.abs(sp), fl = clamp(P.flipVel / 5.5, -1, 1), fa = Math.abs(fl), a = P.airT;
    const reach = (1 - ease(S.timeToLand() / .4)) * (g ? .5 : 1), float = ease(a / .5), pop = P.popped ? Math.max(0, 1 - a / .30) : 0;
    // legs: long off the snow, drawn up through the top of the arc, reaching down again for the landing
    T.h = mix(.62, .40 - sa * .06 + drift(t * 1.4, 2) * .02, ease(a / .26)); T.h = mix(T.h, .25, ease(fa * 1.2)); T.h = mix(T.h, .64, reach);
    T.bend = .22 + fa * .40; T.bendC = .16 + fa * .34; T.nod = fl > 0 ? fl * .35 : fl * .30; T.nod += reach * .22;
    // ollie: the nose comes up first, then the back foot follows and levels the board
    T.boardP = -(.50 * Math.sin(Math.PI * clamp(a / .30, 0, 1)) * (P.popped ? 1 : .25) - .08 * float * (1 - reach)) * c; T.hipX = T.boardP * .4;
    // shoulders wind up ahead of the spin and pull the hips around after them
    const tw = clamp(P.spinVel * .13, -1.1, 1.1); T.hipY = -.10 * ls + tw * .12; T.twist = -.08 * ls + tw * .36; T.twistC = -.08 * ls + tw * .52; if (sa > .5) T.look = mix(T.look, clamp(tw * 1.2, -1.3, 1.3), .35);
    T.tilt = sp * .08; T.kneeOut = -.12 * fa; T.cock = -sp * .12;
    // a shifty: with nothing else going on, the board drifts one way and the shoulders the other, then they swap back
    const idle = g || skate ? 0 : (1 - ease(sa * 3)) * (1 - ease(fa * 3)) * ease((a - .18) / .45) * (1 - reach); T.yaw = shifty * .72 * idle; T.twist -= shifty * .20 * idle; T.twistC -= shifty * .26 * idle; T.hipX += shifty * .10 * idle; T.hz -= shifty * .05 * idle; T.h -= .07 * idle; T.bendC += .08 * idle; T.tilt += shifty * .10 * idle;
    const sw = t * (1.5 + Math.min(a, 1.5)); put(0, 1.05 + float * .22 + drift(sw, 3) * .22 + pop * .5, .30 + drift(sw, 5) * .22 + pop * .5, .48 + drift(sw, 7) * .14, .05, .35); put(1, .95 + float * .20 + drift(sw, 11) * .22 + pop * .4, .02 + drift(sw, 13) * .22 + pop * .4, .52 + drift(sw, 17) * .14, .05, .35);
    // spinning: the leading arm wraps across the chest, the other is pulled in behind it
    if (sa > .15) { const k = ease((sa - .15) / .6), d = sp * ls > 0 ? 1 : 0, L = A[d], R = A[1 - d]; L.r = mix(L.r, .22, k); L.s = mix(L.s, 1.05, k); L.e = mix(L.e, 1.55, k); R.r = mix(R.r, .62, k); R.s = mix(R.s, .45, k); R.e = mix(R.e, 1.35, k); }
    if (fa > .15) { const k = ease((fa - .15) / .6); for (const q of A) { q.r = mix(q.r, .30, k); q.s = mix(q.s, fl > 0 ? 1.35 : 1.15, k); q.e = mix(q.e, .95, k); } }
    if (reach > 0) { for (let i = 0; i < 2; i++) { const q = A[i]; q.r = mix(q.r, i ? .95 : 1.05, reach * .8); q.s = mix(q.s, .45, reach * .8); q.e = mix(q.e, .55, reach * .8); } }
    if (g) {     // grabs: reach first, then bone it out further the longer it's held; the free arm floats
      if (gw < .06) gl = ls;     // the hand that grabbed keeps hold, even when a spin turns front into back
      const m = i => gl === ls ? i : 1 - i, k = ease(P.grabT / .22), more = ease((P.grabT - .15) / .7), sway = drift(t * 1.7, 4) * .16; T.h = mix(T.h, .24, k); T.boardP *= 1 - k;
      if (g === 'indy') { T.bend += .42 * k; T.bendC += .28 * k; T.tx = (.22 + .34 * more) * gl * k; put(m(0), 2.05 + more * .5 + sway, .45, .28, -.2, .8); put(m(1), .1, 1.5, .1); }
      if (g === 'method') { T.bend -= .02; T.bendC -= .10 * more; T.tz = (.55 + .48 * more) * k; T.hx = .05 * more; T.twistC += .2 * more * gl; put(m(0), .3, -1.2, .2); put(m(1), 1.85 + more * .6 + sway, .55, .3, -.2, .8); }
      if (g === 'tail') { T.bend += .22 * k; T.bendC += .14 * k; T.tx = -(.20 + .30 * more) * k * gl; T.hz = -.05 * gl; put(m(0), 1.75 + more * .4 + sway, .4, .35, -.2, .7); put(m(1), .2, -.7, .15); }
      if (g === 'nose') { T.bend += .36 * k; T.bendC += .26 * k; T.tx = (.22 + .32 * more) * k * gl; T.hz = .05 * gl; put(m(0), .15, 1.45, .1); put(m(1), 1.8 + more * .5 + sway, .3, .35, -.2, .7); }
      T.nod -= .15 * k;
    }
    if (P.bt) {  // snowskate flip: knees snap up, eyes drop to the board, hands ride high until it's caught
      const e = 1 - Math.pow(1 - Math.min(1, P.bt.prog), 2), m = Math.sin(Math.min(1, P.bt.prog) * Math.PI); by = P.bt.ry * e; bz = P.bt.rx * e; lift = m * .34; T.boardP *= 1 - m;
      T.h = .30; T.bend = .26; T.bendC = .22; T.nod = .5; T.look *= .7; put(0, 1.38 + drift(t * 5, 3) * .15, .5, .6, -.1, .7); put(1, 1.25 + drift(t * 5, 9) * .15, .15, .65, -.1, .7);
    }
  } else {
    const tuck = input.tuck && !skate ? 1 : 0, calm = 1 - Math.min(1, deep * 1.5 + tuck);
    // looking around now and then while cruising
    glanceT -= dt; if (glanceT < 0) { glanceTo = glanceTo ? 0 : (Math.random() < .5 ? -1 : 1) * (.35 + Math.random() * .45); glanceT = glanceTo ? .7 + Math.random() * .9 : 4 + Math.random() * 6; } glance = mix(glance, glanceTo * calm, 1 - Math.exp(-dt * 5));
    // weight moves: up and light between turns, down and heavy in the belly of one
    const switching = Math.min(1, Math.abs(ch.edge.v) * .30);
    T.h = .535 + drift(t * .7, 1) * .028 + Math.sin(t * 1.9) * .006 - tuck * .15 - deep * .15 + switching * .07; T.hz = (drift(t * .55, 4) * .055 * calm + tuck * .06 - spd * .015) * ls; T.hipX = drift(t * .6, 8) * .03 * calm;
    T.edge = -edge * (.16 + .20 * spd); T.kneeZ = steer * .12 * ls;
    // toeside: hips press forward over the toes and the back stays tall. Heelside: sit into it and fold at the waist
    T.hx = toe * .07 - heel * .13 * (.6 + spd * .5) - tuck * .03; T.bend = .16 + spd * .04 + tuck * .26 - toe * .10 + heel * .22; T.bendC = .15 + tuck * .20 + toe * .02 + heel * .10;
    T.hipY = -.10 * ls + steer * .10; T.twist = -.12 * ls + steer * .16 + drift(t * .5, 2) * .04; T.twistC = -.12 * ls + steer * .20 + drift(t * .62, 6) * .05; T.look += input.turn * .38 + glance; T.nod = -.05 - tuck * .12 + heel * .06; T.cock = steer * .14 * c;
    T.tilt = drift(t * .52, 12) * .035 * calm; T.tiltC = -T.tilt * .5 + steer * .05;
    put(0, .62 + deep * .25 + heel * .30 - tuck * .22 + drift(t * .8, 3) * .14, .38 + toe * .30 + heel * .25 + tuck * .75 + drift(t * .7, 5) * .17, .72 - deep * .22 + tuck * .55, .28); put(1, .55 + deep * .35 + toe * .12 - tuck * .20 + drift(t * .74, 15) * .14, -.06 - heel * .30 + toe * .42 + tuck * .85 + drift(t * .66, 19) * .17, .62 - deep * .28 + tuck * .60, .28);
    // see the lip coming: sink, arms back, then drive up through it
    load = mix(load, S.lip > 0 && S.lip < .62 ? ease((.62 - S.lip) / .34) * ease(S.lip / .10) : 0, 1 - Math.exp(-dt * 16)); T.h -= load * .17; T.bend += load * .14; T.bendC += load * .10; T.nod -= load * .10; swing(0, .05 * load, -.55 * load, .1 * load); swing(1, .15 * load, -.65 * load, 0);
    if (S.lip > 0 && S.lip < .10) { T.h = .66; swing(0, .4, .5, 0); swing(1, .4, .5, 0); }
    // coming off a landing: hands drop, chest folds, then it all rises again
    const settle = Math.max(0, 1 - landT / .55); if (settle) { swing(0, .25 * settle, .35 * settle, -.2 * settle); swing(1, .30 * settle, .20 * settle, -.2 * settle); }
    if (P.press) {   // press or butter: hips slide out over one end, the other end floats, shoulders steer
      const n = (P.press === 'nose' ? 1 : -1) * ls, sv = clamp(P.spinVel * .10, -.6, .6); T.boardP = n * .30; T.up = .17; T.hz = n * .20; T.hipX = n * .14; T.tilt = -n * .16; T.tiltC = -n * .12; T.h = .47; T.bend = .24; T.bendC = .16; T.twist += sv * .45; T.twistC += sv * .65; T.edge *= .3; T.nod = .12;
      const d = n * ls; put(0, 1.15 + d * -.25 + drift(t * 2.6, 3) * .14, .25 + drift(t * 2.2, 5) * .16, .42, 0, .4); put(1, 1.10 + d * .25 + drift(t * 2.4, 9) * .14, .05 + drift(t * 2.1, 7) * .16, .40, 0, .4);
    }
    if (P.manual) {
      const n = (P.manual === 'nose' ? 1 : -1) * ls, b = P.bal, bv = clamp(P.balV, -2, 2); T.boardP = n * .26 + b * .06; T.up = .09; T.hz = n * .15 - b * .05; T.hipX = n * .10; T.tilt = -n * .12 + b * .26; T.tiltC = -b * .14; T.h = .47; T.bend = .20; T.nod = .15; T.edge *= .4;
      put(0, 1.22 + b * .6 + bv * .22 + drift(t * 2.9, 3) * .10, .3, .36, 0, .5); put(1, 1.15 - b * .6 - bv * .22 + drift(t * 2.5, 9) * .10, .02, .34, 0, .5);
    }
    // every push is a whole stroke, with a moment of coasting between them once there's speed
    rest -= dt; if (skate && input.tuck && !P.manual && !stroke && rest <= 0) { stroke = true; stepU = 0; } if (P.manual) stroke = false; if (stroke) step = 1;
  }

  // snowskate push: the back foot steps down beside the board, drives back along the snow, and swings through again
  const k = out.step; if (air || grind || crash) stroke = false; if (stroke) { stepU += dt / .78; if (stepU > .93) { stroke = false; rest = P.speed > 11 ? .95 : .10; } }
  k.w = mix(k.w, step, 1 - Math.exp(-dt * (step ? 9 : 11))); if (air || grind || crash) k.w *= Math.exp(-dt * 6);
  if (k.w > .002) {
    const u = Math.min(stepU, 1), f = ls; k.s = -ls; let z, y, pitch;
    if (u < .18) { const q = ease(u / .18); z = mix(.02, .30, q); y = mix(.24, .115, q); pitch = mix(.1, .15, q); } else if (u < .55) { const q = (u - .18) / .37; z = mix(.30, -.52, q); y = .115 + ease((q - .7) / .3) * .05; pitch = -ease((q - .55) / .45) * .55; } else { const q = (u - .55) / .45, e = ease(q); z = mix(-.52, .02, e); y = .165 + Math.sin(q * Math.PI) * .13 + q * .075; pitch = mix(-.7, .1, e); }
    k.x = .27; k.y = y; k.z = z * f; k.yaw = -1.15 * ls; k.pitch = pitch;
    const drive = u < .55 ? Math.sin(clamp(u / .55, 0, 1) * Math.PI) : 0, back = Math.sin(u * TAU - .6), w = k.w;
    T.h = mix(T.h, .55 - drive * .10, w); T.hz += .13 * f * w; T.hx += (.05 + drive * .03) * w; T.bend += (.14 + drive * .12) * w; T.bendC += .10 * w; T.hipY -= .34 * ls * w; T.twist -= (.12 + back * .08) * ls * w; T.twistC += (-.16 + back * .14) * ls * w; T.nod -= .12 * w; T.edge *= 1 - w;
    swing(0, -.10 * w, back * .55 * w, .15 * w); swing(1, -.05 * w, -back * .60 * w, .15 * w);
  }
  // caught an edge or landed crooked: windmill it back
  if (wobble > 0) { wobble = Math.max(0, wobble - dt * .95); const q = wobble * wobble, p = t * 13; T.tilt += Math.sin(p) * .22 * q; T.tiltC += Math.sin(p - .9) * .26 * q; T.bend += Math.cos(p * .8) * .14 * q; T.hx += Math.sin(p * .8) * .07 * q; swing(0, .5 * q + Math.sin(p) * .7 * q, Math.cos(p) * .8 * q, 0); swing(1, .5 * q - Math.sin(p) * .7 * q, -Math.cos(p) * .8 * q, 0); }

  // forces, as pushes on the springs
  if (wasAir && !air && !crash) { const hit = clamp(-airV, 0, 26) * (grind ? .4 : 1); landT = 0; ch.bend.v += hit * .11; ch.bendC.v += hit * .13; ch.nod.v += hit * .12; ch.hx.v -= hit * .012; ch.boardP.v += hit * .03 * c; for (const a of arms) { a.r.v -= hit * .20; a.s.v += hit * .10; a.e.v -= hit * .10; a.w.v += hit * .3; a.u.v -= hit * .2; } }
  if (!wasAir && air) shifty = (Math.random() < .5 ? -1 : 1) * (.6 + Math.random() * .5);
  if (!wasAir && air && P.popped) { ch.bend.v -= 1.4; ch.bendC.v -= 1.2; for (const a of arms) { a.r.v += 5; a.s.v += 3.5; } }
  wasAir = air;
  if (!crash) {
    const g = ay * dt; ch.h.v -= g * .032; ch.bend.v += g * .020; ch.bendC.v += g * .026; ch.nod.v += g * .030;
    for (let i = 0; i < 2; i++) { const a = arms[i]; a.r.v -= g * .055 * (i ? 1.15 : 1); a.w.v += g * .10; a.u.v -= g * .05; a.s.v += side * dt * c * -.05; a.s.v -= spinA * dt * .05 * (i ? -1 : 1); }
    ch.tiltC.v -= side * dt * .012; ch.twistC.v -= spinA * dt * .03;
    if (P.grounded) {   // the board follows the snow under it; knees take up what the body doesn't
      const fx = Math.sin(P.heading) * .7, fz = Math.cos(P.heading) * .7, sl = Math.atan((S.groundH(P.x + fx, P.z + fz) - S.groundH(P.x - fx, P.z - fz)) / 1.4), res = clamp(-sl - P.pitch, -.3, .3);
      T.boardP += res * .8 * c; T.hipX += res * .35 * c; const rough = spd * spd * .010 * (1 + deep); T.h += drift(t * 21, 3) * rough; T.edge += drift(t * 17, 9) * rough * 1.2;
    }
  }

  // run the springs in small steps so slow frames can't blow them up
  const n = Math.max(1, Math.ceil(dt * 120)), q = dt / n, run = (o, x) => { const w = o.w * loose; o.v += ((x - o.x) * w * w - 2 * o.z * w * o.v) * q; o.x += o.v * q; };
  for (let i = 0; i < n; i++) { for (const key in ch) run(ch[key], T[key]); for (let j = 0; j < 2; j++) { const a = arms[j], b = A[j]; run(a.r, b.r); run(a.s, b.s); run(a.e, b.e); run(a.w, b.w - clamp(a.s.v * .05 + a.e.v * .05, -.5, .5)); run(a.u, b.u); } }
  ch.h.x = clamp(ch.h.x, .22, .70);
  for (const key in ch) out[key] = ch[key].x;
  for (let j = 0; j < 2; j++) for (const key in arms[j]) out.arms[j][key] = arms[j][key].x;
  for (const a of out.arms) { a.r = clamp(a.r, -.1, 2.9); a.e = clamp(a.e, .06, 2.1); a.w = clamp(a.w, -.8, .9); }
  out.bend = clamp(out.bend, -.35, 1.1); out.bendC = clamp(out.bendC, -.35, .8); out.nod = clamp(out.nod, -.6, .7);
  const gr = air && P.grab, sameGrab = gr && (gr === gn || gw < .06); if (sameGrab) gn = gr;      // let go of one grab before reaching for the next
  gw = mix(gw, sameGrab ? 1 : 0, 1 - Math.exp(-dt * (sameGrab ? 10 : gr ? 16 : 9))); const G = GRAB_AT[gn];
  // a flip trick caught a touch early finishes its turn into the feet
  if (P.bt) { liftX = lift; byX = by; bzX = bz; } else { const f = Math.exp(-dt * 24); liftX *= f; byX = wrap(byX) * f; bzX = wrap(bzX) * f; }
  Object.assign(out, { lift: liftX, boardLift: .55, boardY: byX, boardZ: bzX, ls, grabW: gw, grabHand: G.hand * gl, grabAt: G.at[gl] });
  return out;
}
