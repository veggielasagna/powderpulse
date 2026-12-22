// The mountain and the street: course generation and the height of the snow anywhere.
const clamp = (v,a,b) => Math.max(a, Math.min(b, v)), lerp = (a,b,t) => a + (b-a)*t, TAU = Math.PI*2;
/* ---------- RNG + noise ---------- */
export function mulberry32(a){ return function(){ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
function makeNoise(seed){
  const r = mulberry32(seed), p = new Float32Array(512);
  for(let i=0;i<512;i++) p[i] = r()*2-1;
  const hv = (a,b) => { let n = Math.imul(a,374761393) + Math.imul(b,668265263); n = Math.imul(n^(n>>>13),1274126177); return p[(n>>>0)&511]; };
  return (x,y) => {
    const xi=Math.floor(x), yi=Math.floor(y), xf=x-xi, yf=y-yi;
    const u=xf*xf*(3-2*xf), v=yf*yf*(3-2*yf);
    return lerp(lerp(hv(xi,yi),hv(xi+1,yi),u), lerp(hv(xi,yi+1),hv(xi+1,yi+1),u), v);
  };
}

/* ---------- Course generation ---------- */
export const W = 90;
export const G = 24;
export let course = null;
export function genCourse(peak, seed, free=false, skate=false){
  if(skate) return genSkateSpot(peak, seed);
  const rng = mulberry32(seed);
  const L = free ? 3600 : 900 + peak*250;
  const diff = free ? 2 : peak;
  const c = { peak, seed, free, L, grade: 0.26 + Math.min(diff,6)*0.02, bumpy:1, n: makeNoise(seed), kickers:[], cliffs:[], pitches:[], stairs:[], rails:[], trees:[], flakes:[], rocks:[], rng };
  course = c;
  let z = 90;
  while(z < L-140){
    const r = rng();
    if(r < 0.30){                       // jump line: 2-3 kickers in a row
      const x = (rng()-.5)*40, n = 2 + (rng()*2|0), size = 2 + rng()*1.5 + diff*0.2;
      for(let i=0;i<n;i++) c.kickers.push({ z:z+i*46, x:x+(rng()-.5)*6, len:8+size*1.3, h:size+rng()*0.8, w:5+rng()*2 });
      z += n*46 + 35;
    } else if(r < 0.52){                // mega kicker that launches you over a steep landing pitch
      const h = 6.5 + rng()*3 + diff*0.35, len = 19 + rng()*6, x = (rng()-.5)*30;
      c.kickers.push({ z, x, len, h, w:9+rng()*3, mega:true });
      c.pitches.push({ z: z+len+8, len: 42+rng()*16, d: 15+rng()*8+diff*1.2 });
      z += len + 130;
    } else if(r < 0.74){                // big cliff with a steep runout
      const d = 8 + rng()*9 + diff*1.6;
      c.cliffs.push({ z, d, kick: rng() < 0.6 });
      c.pitches.push({ z: z+4, len: 34, d: d*0.45 });
      z += 120;
    } else if(r < 0.88){                // single medium kicker
      c.kickers.push({ z, x:(rng()-.5)*48, len:9+rng()*5, h:2.6+rng()*2.4+diff*0.25, w:5+rng()*3 });
      z += 70 + rng()*30;
    } else z += 55;                     // open snow
  }
  indexCourse(c);
  const treeCount = Math.round(L*0.16*(1+Math.min(diff,6)*0.25));
  for(let i=0;i<treeCount;i++){
    const x = (rng()*2-1)*(W/2-4), tz = 70 + rng()*(L-90);
    let ok = true;
    for(const k of c.kickers){
      const before = k.mega ? 45 : 28, after = k.mega ? 75 : 28, pad = k.mega ? 12 : 5;
      if(tz > k.z-before && tz < k.z+k.len+after && Math.abs(x-k.x) < k.w+pad){ ok=false; break; }
    }
    for(const cl of c.cliffs) if(tz > cl.z-14 && tz < cl.z+22) ok=false;
    if(Math.abs(x) < 6 && tz < 140) ok=false;
    if(ok) c.trees.push({ x, z:tz, s:0.8+rng()*0.7 });
  }
  c.trees.sort((a,b)=>a.z-b.z);
  // decorative trees + rocks outside the rideable lane, on the side walls
  for(let i=0;i<L*0.12;i++){ const side = rng()<.5?-1:1; c.trees.push({ x: side*(W/2+2+rng()*22), z: rng()*(L+120)-20, s:0.9+rng()*0.9, deco:true }); }
  c.trees.sort((a,b)=>a.z-b.z);
  for(let i=0;i<L*0.05;i++){ const side = rng()<.5?-1:1; c.rocks.push({ x: side*(W/2-8+rng()*16), z: rng()*L, s:1+rng()*2.2, r:rng()*TAU }); }
  // crystals follow the real flight path off each kicker
  for(const k of c.kickers){
    const arc = simJump(k.x, k.z - (k.mega ? 30 : 20), k.mega ? 30 : 26, k.mega ? 0.24 : 0.18);
    arc.slice(0, k.mega ? 12 : 7).forEach(p => c.flakes.push({ x:p.x, z:p.z, y:p.y+0.9, got:false }));
  }
  let fz = 60;
  while(fz < L-40){
    const x = (rng()-.5)*60, sway = (rng()-.5)*0.25;
    for(let i=0;i<6;i++){ const zz=fz+i*5, xx=x+sway*i*5; if(!nearTree(c, xx, zz, 3)) c.flakes.push({ x:xx, z:zz, y:groundH(xx,zz)+1.2, got:false }); }
    fz += 70 + rng()*60;
  }
  c.flakes.sort((a,b) => a.z - b.z);
  c.flakeZ = Float32Array.from(c.flakes, f => f.z);
  c.yTop = groundH(0, 0); c.yEnd = groundH(0, L);
  return c;
}
function nearTree(c,x,z,r){ for(const t of c.trees){ if(Math.abs(t.z-z)<r && Math.abs(t.x-x)<r) return true; } return false; }
/* ---------- Snowskate spot: a snowy street that steps down between buildings ----------
   Long ledges along the storefronts, benches, flat bars, small launch ramps, and stair sets with
   straight or kinked handrails. Rails are polylines {x, w, h, pts:[{z,y}]} grinded along +z. */
function genSkateSpot(peak, seed){
  const rng = mulberry32(seed);
  const L = 1100;
  const c = { peak, seed, free:true, skate:true, L, grade:0.09, bumpy:0.16, n: makeNoise(seed), kickers:[], cliffs:[], pitches:[], stairs:[], rails:[], trees:[], flakes:[], rocks:[], buildings:[], lamps:[], gaps:[], blocks:[], rng };
  course = c;
  let z = 45;
  while(z < L-70){
    const r = rng();
    if(r < 0.27){                                         // stair set with handrails, sometimes kinked; big sets double as gaps
      const n = 5 + (rng()*8|0), len = n*1.05, d = n*0.36;
      c.stairs.push({ z, len, d, n });
      let end = z + len, pz;
      if(rng() < 0.4){
        const n2 = 4 + (rng()*3|0), len2 = n2*1.05, gap = 3.2;
        c.stairs.push({ z:end+gap, len:len2, d:n2*0.36, n:n2 });
        pz = [z-1.6, z+0.15, end+0.25, end+gap-0.1, end+gap+len2+0.9];
        end += gap + len2;
      } else pz = [z-1.6, z+0.15, end+0.9];
      const xs = rng() < 0.5 ? [-3.4, 3.4] : [(rng()<.5?-1:1)*(2.5+rng()*4)];
      for(const x of xs) c.rails.push({ kind:'rail', x, w:0.05, h:0.86, pz });
      z = end + 32;
    } else if(r < 0.43){                                  // street gap: pop off a raised plaza edge over snowed-in planters
      const d = 1.8 + rng()*1.6, gapLen = 4 + rng()*3.5, edge = z + 6;
      c.cliffs.push({ z:edge, d, kick:true });
      c.gaps.push({ z:edge, len:gapLen });
      for(let bx = -13; bx < 13; bx += 5.6) c.blocks.push({ x:bx + 2.4, z:edge + 1.2 + gapLen/2, w:4.8, d:gapLen, h:0.85 });
      z = edge + gapLen + 34;
    } else if(r < 0.58){                                  // long ledges along the storefronts
      const side = rng() < .5 ? -1 : 1, x = side*(9 + rng()*13), len = 14 + rng()*16;
      c.rails.push({ kind:'ledge', x, w:0.34, h:0.5, pz:[z, z+len] });
      if(rng() < 0.5){ const len2 = len*0.7; c.rails.push({ kind:'ledge', x:-x*0.55, w:0.34, h:0.42, pz:[z+7, z+7+len2] }); }
      z += len + 24;
    } else if(r < 0.70){                                  // flat bar in the open
      const x = (rng()-.5)*16, len = 8 + rng()*9;
      c.rails.push({ kind:'rail', x, w:0.05, h:0.55, pz:[z, z+len] });
      z += len + 22;
    } else if(r < 0.80){                                  // a row of benches
      const x = (rng()<.5?-1:1)*(6 + rng()*14);
      for(let i=0;i<3;i++) c.rails.push({ kind:'bench', x, w:0.3, h:0.46, pz:[z+i*7.5, z+i*7.5+3.4] });
      z += 32;
    } else if(r < 0.93){                                  // small launch ramp for flip tricks
      c.kickers.push({ z, x:(rng()-.5)*20, len:4.5, h:1.0+rng()*0.5, w:2.6 });
      z += 30;
    } else z += 22;
  }
  indexCourse(c);
  for(const r of c.rails){
    // ledges and benches sit on the snow, so they follow it in short pieces; rails stay straight between their posts
    if(r.kind !== 'rail'){ const z0 = r.pz[0], z1 = r.pz[r.pz.length-1], n = Math.max(1, Math.round((z1-z0)/3)); r.pz = Array.from({length:n+1}, (_,i) => z0 + (z1-z0)*i/n); }
    r.pts = r.pz.map(zz => ({ z:zz, y: groundH(r.x, zz) + r.h })); r.z0 = r.pz[0]; r.z1 = r.pz[r.pz.length-1];
  }
  c.rails.sort((a,b) => a.z0 - b.z0);
  // buildings line both sides; lamps on the sidewalks
  for(const side of [-1,1]){
    let bz = -30;
    while(bz < L+60){ const w = 12 + rng()*16; c.buildings.push({ side, z:bz + w/2, w, d:10 + rng()*8, h:12 + rng()*30, kind:(rng()*3)|0, lit:(rng()*2)|0 }); bz += w + 0.6 + rng()*3; }
    for(let lz = 10 + rng()*10; lz < L+40; lz += 20 + rng()*8) c.lamps.push({ x: side*29.5, z: lz });
  }
  // crystals hover over the rails and ledges, so grinding a line collects them
  for(const r of c.rails) for(let zz = r.z0 + 0.8; zz < r.z1 - 0.5; zz += 2.2) c.flakes.push({ x:r.x, z:zz, y:railAt(r, zz).y + 0.9, got:false });
  for(const gp of c.gaps){
    simJump(0, gp.z - 16, 11, 0.12).slice(0, 7).forEach(p => c.flakes.push({ x:p.x, z:p.z, y:p.y + 0.9, got:false }));
  }
  for(let fz = 60; fz < L-40; fz += 90 + rng()*60){
    const x = (rng()-.5)*24;
    for(let i=0;i<5;i++) c.flakes.push({ x, z:fz+i*4, y:groundH(x, fz+i*4) + 1.0, got:false });
  }
  c.flakes.sort((a,b) => a.z - b.z);
  c.flakeZ = Float32Array.from(c.flakes, f => f.z);
  c.yTop = groundH(0, 0); c.yEnd = groundH(0, L);
  return c;
}
export function railAt(r, z){
  const p = r.pts;
  for(let i=0;i<p.length-1;i++){
    if(z <= p[i+1].z || i === p.length-2){
      const t = clamp((z - p[i].z)/(p[i+1].z - p[i].z), 0, 1);
      return { y: lerp(p[i].y, p[i+1].y, t), slope: (p[i+1].y - p[i].y)/(p[i+1].z - p[i].z) };
    }
  }
  return { y: p[0].y, slope: 0 };
}

/* Terrain features are indexed once per course so each height lookup only touches what's nearby:
   kickers (and cliff lips) sit in 16 m buckets; drops (cliffs, steep pitches, stair sets) never
   un-drop, so everything fully behind you is one prefix sum found by binary search. */
const BUCKET = 16;
function indexCourse(c){
  const bumps = c.kickers.map(k => ({ z:k.z, len:k.len, x:k.x, w:k.w, h:k.h }));
  for(const cl of c.cliffs) if(cl.kick) bumps.push({ z:cl.z-5, len:5, h:1.1, full:true });
  c.kb = new Map();
  for(const b of bumps){
    for(let i=Math.floor(b.z/BUCKET); i<=Math.floor((b.z+b.len)/BUCKET); i++){ if(!c.kb.has(i)) c.kb.set(i, []); c.kb.get(i).push(b); }
  }
  const drops = [];
  for(const cl of c.cliffs) drops.push({ z0:cl.z, z1:cl.z+1.5, d:cl.d, shape:0 });
  for(const p of c.pitches) drops.push({ z0:p.z, z1:p.z+p.len, d:p.d, shape:1 });
  for(const s of (c.stairs || [])) drops.push({ z0:s.z, z1:s.z+s.len, d:s.d, shape:2, n:s.n });
  drops.sort((a,b) => a.z0 - b.z0);
  c.drops = drops; c.dropPre = [0]; c.dropMax = 0;
  for(const d of drops){ c.dropPre.push(c.dropPre[c.dropPre.length-1] + d.d); c.dropMax = Math.max(c.dropMax, d.z1 - d.z0); }
}
function dropShape(d, t){
  if(t >= 1) return 1;
  if(d.shape === 0) return t;
  if(d.shape === 1) return t*t*(3-2*t);
  const s = t*d.n, k = Math.floor(s), f = s - k;                 // stairs: flat treads, quick risers
  return (k + (f > 0.82 ? (f-0.82)/0.18 : 0)) / d.n;
}
function dropAt(c, z){
  const a = c.drops; let lo = 0, hi = a.length;
  while(lo < hi){ const m = (lo+hi)>>1; if(a[m].z0 < z) lo = m+1; else hi = m; }
  let total = c.dropPre[lo];                                     // every drop that has started
  for(let j=lo-1; j>=0 && z - a[j].z0 < c.dropMax; j--){ const d = a[j]; if(z < d.z1) total -= d.d*(1 - dropShape(d, (z-d.z0)/(d.z1-d.z0))); }
  return total;
}
export function groundH(x, z){
  const c = course;
  let h = -z*c.grade + c.n(x*0.025, z*0.02)*5*c.bumpy + c.n(x*0.08+50, z*0.08)*1.2*c.bumpy;
  const ax = Math.abs(x), e = W/2-12;
  // mountains curve up at the sides like a natural half-pipe, then climb steadily; streets stay flat to the buildings
  if(ax > e){ const d = ax-e; h += c.skate ? d*d*0.004 : d < 6.5 ? d*d*0.09 : 3.8 + (d-6.5)*1.17; }
  const b = c.kb.get(Math.floor(z/BUCKET));
  if(b) for(let i=0;i<b.length;i++){
    const k = b[i], t = (z-k.z)/k.len;
    if(t>0 && t<1){
      if(k.full){ h += k.h*t*t; continue; }
      const dx = Math.abs(x-k.x); if(dx < k.w){ const f = dx < k.w-2 ? 1 : (k.w-dx)/2; h += k.h*t*t*f; }
    }
  }
  return h - dropAt(c, z);
}
/* Ride a straight line at a fixed speed and record where you fly after the first real takeoff */
function simJump(x, z, v, every){
  const dt = 1/120, pts = [];
  let y = groundH(x,z), vy = 0, g = true, air = 0, next = every;
  for(let i=0;i<120*7;i++){
    z += v*dt; const gh = groundH(x,z);
    if(g){
      if(gh < y + (vy - G*dt)*dt - 0.03){ g=false; air=0; next=every; pts.length=0; y += vy*dt; }
      else { vy = clamp((gh-y)/dt,-60,22); y = gh; }
    } else {
      air += dt; vy -= G*dt; y += vy*dt;
      if(air >= next){ pts.push({x, y, z}); next += every; }
      if(y <= gh){ if(air > 0.5) return pts; g = true; y = gh; pts.length = 0; }
    }
  }
  return pts;
}


/* the slope behind the menus: open snow, the rider weaving down the middle */
export const titlePath = z => Math.sin(z*0.052)*7.5 + Math.sin(z*0.021)*5;
export function titleCourse(){
  const c = genCourse(2, 7, true); c.kickers = []; c.cliffs = []; c.pitches = []; c.flakes = []; indexCourse(c);
  c.trees = c.trees.filter(t => Math.abs(t.x - titlePath(t.z)) > 6.5); return c;
}
