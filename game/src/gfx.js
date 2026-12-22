// Renderer, shared lighting, toon materials, shadows, sky and the final picture (glow, sun shafts, colour, speed blur).
// Everything is lit in linear HDR; the last pass tone-maps to the screen.
import * as THREE from 'three';

const V3 = THREE.Vector3;
export const canvas = document.getElementById('game');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.autoClear = false;
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;      // the final pass writes sRGB itself
export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(66, 1, 0.3, 2600);
const gl = renderer.getContext();
const HDR = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));

/* ---------- Quality ---------- */
export const TIERS = {
  high:  { shadow: 2048, cascades: 2, msaa: 4, shafts: 1, blur: 1, pr: 2, step: 1, snowfall: 700 },
  light: { shadow: 1024, cascades: 1, msaa: 2, shafts: 0, blur: 0, pr: 1.5, step: 1.5, snowfall: 260 }
};
export const quality = { name: 'high', ...TIERS.high };

/* ---------- Shared uniforms: one object each, used by every material ---------- */
const col = h => new THREE.Color(h);
export const U = {
  uTime: { value: 0 },
  uSun: { value: new V3(0.35, 0.42, 0.85).normalize() },
  uSunCol: { value: new THREE.Color(1.22, 1.02, 0.86) },
  uFogCol: { value: col(0x8488b8) },
  uFogSun: { value: col(0xf0b9a0) },
  uFogK: { value: 0.0039 },
  uSkyTop: { value: col(0x1a2350) }, uSkyMid: { value: col(0x6a6aa8) }, uSkyLow: { value: col(0xe9ab9c) },
  uSh0: { value: null }, uSh1: { value: null },
  uShM0: { value: new THREE.Matrix4() }, uShM1: { value: new THREE.Matrix4() },
  uShOn: { value: 2 }, uShPx: { value: 1 / 2048 },
  uNoise: { value: null },
  uRider: { value: new V3() }
};
const MOODS = {
  mountain: { sun: [0.36, 0.43, 0.83], sunCol: [1.12, 1.02, 0.95], fog: 0x8088bc, fogSun: 0xf0b9a0, k: 0.0034, top: 0x18224f, mid: 0x626bab, low: 0xdfa9a8 },
  street:   { sun: [0.13, 0.33, 0.93], sunCol: [1.16, 0.95, 0.80], fog: 0x6c70a6, fogSun: 0xf3a987, k: 0.0050, top: 0x141a40, mid: 0x5a5490, low: 0xe89c92 }
};
export function setMood(name) {
  const m = MOODS[name];
  U.uSun.value.set(...m.sun).normalize(); U.uSunCol.value.setRGB(...m.sunCol);
  U.uFogCol.value.set(m.fog); U.uFogSun.value.set(m.fogSun); U.uFogK.value = m.k;
  U.uSkyTop.value.set(m.top); U.uSkyMid.value.set(m.mid); U.uSkyLow.value.set(m.low);
}

/* Tileable noise: RG = slope of the snow surface, B = height, A = white noise */
{
  const N = 256, h = new Float32Array(N * N), data = new Uint8Array(N * N * 4);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [cells, amp, sx] of [[4, 1, 1], [8, .55, 2], [16, .34, 2], [32, .2, 2], [64, .1, 1]]) {
    const cx = cells, cy = Math.max(2, Math.round(cells / sx)), g = Float32Array.from({ length: cx * cy }, rnd);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = x / N * cx, fy = y / N * cy, ix = fx | 0, iy = fy | 0, u = fx - ix, v = fy - iy;
      const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v), a = (i, j) => g[((iy + j) % cy) * cx + (ix + i) % cx];
      h[y * N + x] += amp * ((a(0, 0) * (1 - su) + a(1, 0) * su) * (1 - sv) + (a(0, 1) * (1 - su) + a(1, 1) * su) * sv);
    }
  }
  let mn = 9, mx = -9; for (const v of h) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const H = (i, j) => (h[((y + j + N) % N) * N + (x + i + N) % N] - mn) / (mx - mn), i = (y * N + x) * 4;
    data[i] = Math.max(0, Math.min(255, 128 + (H(1, 0) - H(-1, 0)) * 900)); data[i + 1] = Math.max(0, Math.min(255, 128 + (H(0, 1) - H(0, -1)) * 900));
    data[i + 2] = H(0, 0) * 255; data[i + 3] = rnd() * 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  U.uNoise.value = t;
}

/* ---------- Lighting shared by every shader ---------- */
export const LIGHT_GLSL = `
uniform vec3 uSun, uSunCol, uFogCol, uFogSun, uRider;
uniform float uTime, uFogK, uShOn, uShPx;
uniform sampler2DShadow uSh0; uniform sampler2DShadow uSh1;
uniform mat4 uShM0, uShM1;
uniform sampler2D uNoise;
float shTaps(sampler2DShadow s, vec3 p, float r){
  float a = 0.0;
  if(uShOn < 1.5){
    a += texture(s, vec3(p.xy + vec2(-.5,-.5)*r, p.z)); a += texture(s, vec3(p.xy + vec2(.5,-.5)*r, p.z));
    a += texture(s, vec3(p.xy + vec2(-.5,.5)*r, p.z)); a += texture(s, vec3(p.xy + vec2(.5,.5)*r, p.z));
    return a * .25;
  }
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) a += texture(s, vec3(p.xy + vec2(x,y)*r, p.z));
  return a / 9.0;
}
float shadowAt(vec3 w, vec3 n){
  if(uShOn < .5) return 1.0;
  vec3 p = (uShM0 * vec4(w + n*.05, 1.0)).xyz;
  vec2 e = abs(p.xy - .5) * 2.0; float m = max(e.x, e.y);
  float s0 = 1.0, k0 = smoothstep(1.0, .86, m);
  if(k0 > 0.0) s0 = shTaps(uSh0, p, uShPx*1.3);
  if(uShOn < 1.5 || k0 >= 1.0) return mix(1.0, s0, k0);
  vec3 q = (uShM1 * vec4(w + n*.35, 1.0)).xyz;
  vec2 f = abs(q.xy - .5) * 2.0; float k1 = smoothstep(1.0, .8, max(f.x, f.y));
  float s1 = k1 > 0.0 ? mix(1.0, shTaps(uSh1, q, uShPx*1.1), k1) : 1.0;
  return mix(s1, s0, k0);
}
vec3 haze(vec3 c, vec3 w){
  vec3 v = w - cameraPosition; float d = length(v); v /= d;
  float f = 1.0 - exp(-pow(d*uFogK, 2.0));
  float s = pow(max(dot(v, uSun), 0.0), 5.0);
  return mix(c, mix(uFogCol, uFogSun, s*.85), f);
}`;

/* ---------- Toon material ----------
   o: color, shade (its shadow colour), soft (terminator width), step, rim, spec, snow (0..1 snow settling on upward faces),
      vcol, map, glow (emissive strength), sway (trees), skin, garment (second colour + split heights), side, terrain, facade */
const VERT = `
varying vec3 vN, vW, vC; varying vec2 vUv; varying vec3 vR;
uniform float uTime;
attribute vec3 aC; attribute vec4 aT; varying vec4 vT;
#include <common>
#include <skinning_pars_vertex>
void main(){
  vec3 transformed = position, objectNormal = normal; vR = position;
  #ifdef VCOL
    vC = aC;
  #else
    vC = vec3(1.0);
  #endif
  #ifdef HAS_T
    vT = aT;
  #else
    vT = vec4(0.0);
  #endif
  #ifdef HAS_UV
    vUv = uv;
  #else
    vUv = vec2(0.0);
  #endif
  #ifdef USE_SKINNING
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <skinning_vertex>
  #endif
  vec4 p = vec4(transformed, 1.0); vec3 n = objectNormal;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vC *= instanceColor;
  #endif
  vec4 w = modelMatrix * p;
  #ifdef SWAY
    float k = position.y*position.y*.0016; w.x += sin(uTime*1.3 + w.z*.3)*k; w.z += cos(uTime*1.1 + w.x*.3)*k;
  #endif
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FRAG = `
${LIGHT_GLSL}
uniform vec3 uColor, uShade, uColor2, uShade2; uniform float uSoft, uStep, uRim, uSpec, uSnow, uGlow; uniform vec4 uSplit; uniform float uOpacity;
#ifdef HAS_MAP
uniform sampler2D map;
#endif
varying vec3 vN, vW, vC, vR; varying vec2 vUv; varying vec4 vT;
const vec3 SNOW = vec3(.66,.69,.86), SNOWSH = vec3(.195,.235,.50);
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
void main(){
  #ifdef SWAY
  { // a tree between the camera and the rider thins out so you never lose sight of yourself
    vec3 rp = uRider + vec3(0.0,.9,0.0) - cameraPosition, wp = vW - cameraPosition; float L = length(rp), a = dot(wp, rp)/L;
    float off = length(wp - rp/L*a), k = (1.0-smoothstep(.55,1.5,off)) * smoothstep(L+.2,L-.8,a) + (1.0-smoothstep(1.2,3.2,length(wp)));
    if(k*.86 > fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))))) discard;
  }
  #endif
  vec3 N = normalize(vN); if(!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW); float dist = distance(cameraPosition, vW);
  vec3 alb = uColor*vC, sh = uShade*vC, glow = vec3(0.0); float soft = uSoft, spec = uSpec, rimK = uRim, snowy = 0.0;
  #ifdef HAS_MAP
    vec4 tx = texture2D(map, vUv); alb *= tx.rgb; sh *= tx.rgb;
  #endif
  #ifdef GARMENT
    // colour blocking follows the garment at rest, so panels and seams stay put as the body moves
    float sp = step(uSplit.x, vR.y); alb = mix(uColor2, uColor, sp); sh = mix(uShade2, uShade, sp);
    float seam = smoothstep(.010,.004,abs(vR.y-uSplit.x)); 
    float baf = uSplit.y > 0.0 ? smoothstep(.0,.16,abs(fract(vR.y*uSplit.y)-.5)*2.0) : 1.0;
    alb *= mix(.72,1.0,baf)*(1.0-.35*seam); sh *= mix(.72,1.0,baf)*(1.0-.35*seam);
  #endif
  #ifdef TERRAIN
    // wind-worked snow: two sizes of ripple bend the light, fading out with distance
    float near = exp(-dist*.02), mid = exp(-dist*.006);
    vec4 n1 = texture2D(uNoise, vW.xz*.021), n2 = texture2D(uNoise, vW.zx*.13 + 3.1);
    vec2 g = (n1.rg-.5)*.70*mid + (n2.rg-.5)*.50*near;
    vec3 Ns = normalize(N - vec3(g.x, 0.0, g.y)*(1.0-vT.x*.75));
    float rock = smoothstep(.54,.48, N.y + (n1.b-.5)*.10 + (n2.b-.5)*.16) * (1.0-vT.x);
    float strata = texture2D(uNoise, vec2(vW.x*.012+vW.z*.012, vW.y*.11)).b, crack = texture2D(uNoise, vec2((vW.x+vW.z)*.05, vW.y*.05)).b;
    vec3 rk = mix(vec3(.115,.105,.19), vec3(.27,.235,.34), smoothstep(.35,.65,strata)) * mix(.65,1.12,crack);
    alb = mix(SNOW, rk, rock); sh = mix(SNOWSH, rk*vec3(.36,.38,.62), rock);
    alb *= mix(vec3(1.0), vec3(.93,.965,1.0), vT.x); 
    alb = mix(alb, alb*vC, 1.0); sh = mix(sh, sh*vC, 1.0);
    sh *= mix(.88, 1.14, n1.b); 
    N = mix(Ns, normalize(N + vec3(g.x,crack-.5,g.y)*1.3), rock); soft = mix(.24,.05,rock);
    // sparse glints close to the board
    vec2 cell = floor(vW.xz*34.0); float r = texelFetch(uNoise, ivec2(mod(cell,256.0)), 0).a; vec3 gd = normalize(vec3(h21(cell+3.1)-.5, .65, h21(cell+7.7)-.5));
    float glint = step(.988, r) * pow(max(dot(reflect(-V, gd), uSun),0.0), 18.0) * smoothstep(26.0,5.0,dist) * (1.0-rock);
  #endif
  if(uSnow > 0.0){
    float nz = texture2D(uNoise, vW.xz*.23 + vW.y*.05).b;
    snowy = smoothstep(.50,.60, N.y + (nz-.5)*.55) * uSnow;
    alb = mix(alb, SNOW, snowy); sh = mix(sh, SNOWSH, snowy); soft = mix(soft,.12,snowy);
  }
  #ifdef FACADE
    // vUv in metres along / up the wall; vT: seed, wall height, wall width, 1 on the street side
    float up = vUv.y, al = vUv.x; float brick = step(.10,fract(up*4.0))*step(.05,fract(al*1.7+floor(up*4.0)*.5));
    alb *= mix(.82,1.0,brick); sh *= mix(.82,1.0,brick);
    float seed = floor(vT.x*64.0+.5)/64.0; vec2 cw = vec2(2.7,3.3); vec2 q = vec2(al, up-4.6)/cw; vec2 id = floor(q), f = fract(q);
    float margin = step(.35,al)*step(al,vT.z-.35);
    if(up > 4.6 && up < vT.y-1.5 && margin > .5){
      vec2 a = abs(f-vec2(.5,.52)); float win = step(a.x,.25)*step(a.y,.30), frame = step(a.x,.30)*step(a.y,.35)-win;
      float mull = win*(1.0-step(.012,abs(f.x-.5)))+win*(1.0-step(.010,abs(f.y-.56)));
      float r = h21(id+seed*17.0), lit = step(.64,r); float cur = step(f.y, .30+h21(id*3.1+seed)*.55);
      vec3 pane = mix(vec3(.05,.06,.14)+vec3(.22,.17,.28)*pow(1.0-abs(dot(N,V)),3.0), vec3(0.0), lit);
      alb = mix(alb, pane, win); sh = mix(sh, pane, win);
      glow += win*lit*mix(vec3(1.5,.80,.34),vec3(1.25,.95,.62),h21(id+9.0))*mix(1.0,.42,cur)*(1.0-.8*min(mull,1.0))*1.15;
      alb = mix(alb, vec3(.42,.43,.52), frame); sh = mix(sh, vec3(.13,.14,.24), frame);
      float sill = step(a.x,.33)*step(abs(f.y-.165),.022); alb = mix(alb,SNOW,sill); sh = mix(sh,SNOWSH,sill);
    } else if(up < 3.7 && vT.w > .5 && margin > .5){
      float bay = fract(al/4.6), bi = floor(al/4.6); float lit = step(.30,h21(vec2(bi,seed*9.0)));
      float win = step(.07,bay)*step(bay,.93)*step(.7,up)*step(up,3.3), mu = step(.02,abs(bay-.36))*step(.02,abs(bay-.66));
      vec3 warm = mix(vec3(1.45,.78,.36), vec3(.62,.95,1.15), step(.78,h21(vec2(bi+3.0,seed))));
      float shelf = .55+.45*step(.16,fract(up*1.4))*step(.3,h21(floor(vec2(al*2.6,up*1.4))+bi));
      alb = mix(vec3(.08,.08,.13), vec3(.04,.05,.10), win); sh = alb*.5;
      glow += win*mu*lit*warm*shelf*.95;
    }
  #endif
  float ndl = dot(N, uSun);
  float shadow = shadowAt(vW, normalize(vN));
  float lit = smoothstep(uStep - soft, uStep + soft, ndl) * smoothstep(.25,.75,shadow);
  float sky = N.y*.5+.5;
  vec3 c = mix(sh*mix(.78,1.12,sky), alb*uSunCol, lit);
  #ifdef TERRAIN
    // a soft half-tone gives open snow its shape: faces turned to the sun glow, flatter ground stays cool
    float face = dot(N, uSun) + (n1.b-.5)*.22*mid + (n2.b-.5)*.10*near;
    vec3 half_ = mix(vec3(.70,.74,.92), vec3(1.12,1.04,1.0), smoothstep(.30,.80,face));
    c = mix(c, c*half_, lit*(1.0-rock));
  #endif
  // light wrapping round edges that face the low sun
  float fr = 1.0 - max(dot(N,V),0.0);
  float rim = smoothstep(.52,.86,fr) * smoothstep(-.35,.5,ndl) * mix(.25,1.0,shadow);
  c += rim*rimK*uSunCol*mix(vec3(.55),alb,.5)*1.5;
  c += smoothstep(.62,.95,fr)*rimK*.16*vec3(.35,.42,.85);
  if(spec > 0.0){ vec3 H = normalize(uSun+V); c += smoothstep(.93,.97,dot(N,H))*spec*uSunCol*mix(.12,1.0,shadow); }
  #ifdef TERRAIN
    c += glint*uSunCol*3.0*lit;
  #endif
  #ifdef LENS
    vec3 R = reflect(-V,N); float e = R.y; vec3 rf = mix(vec3(.95,.42,.30), vec3(.16,.16,.50), smoothstep(-.15,.55,e)); rf = mix(rf, vec3(.10,.42,.55), smoothstep(-.1,-.6,e));
    c = rf*.9 + smoothstep(.90,.97,dot(R,uSun))*vec3(3.0,2.2,1.5) + smoothstep(.02,.0,abs(e-.12))*.25;
  #endif
  c += glow + uGlow*uColor*vC;
  #ifdef HAS_MAP
    c += uGlow*tx.rgb;
  #endif
  c = haze(c, vW);
  gl_FragColor = vec4(c, uOpacity);
}`;
const shared = ['uTime', 'uSun', 'uSunCol', 'uFogCol', 'uFogSun', 'uFogK', 'uSh0', 'uSh1', 'uShM0', 'uShM1', 'uShOn', 'uShPx', 'uNoise', 'uRider'];
export const sharedUniforms = () => Object.fromEntries(shared.map(k => [k, U[k]]));
export function toon(color, shade, o = {}) {
  const defines = {};
  if (o.vcol) defines.VCOL = 1; if (o.terrain) defines.TERRAIN = 1; if (o.facade) defines.FACADE = 1; if (o.sway) defines.SWAY = 1;
  if (o.map) { defines.HAS_MAP = 1; } if (o.map || o.facade) defines.HAS_UV = 1; if (o.terrain || o.facade) defines.HAS_T = 1;
  if (o.garment) defines.GARMENT = 1; if (o.lens) defines.LENS = 1;
  return new THREE.ShaderMaterial({
    defines, vertexShader: VERT, fragmentShader: FRAG, side: o.side ?? THREE.FrontSide, transparent: !!o.transparent,
    polygonOffset: !!o.decal, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: {
      ...sharedUniforms(), uColor: { value: col(color) }, uShade: { value: col(shade) }, uColor2: { value: col(o.color2 ?? color) }, uShade2: { value: col(o.shade2 ?? shade) },
      uSplit: { value: new THREE.Vector4(o.split ?? -99, o.baffle ?? 0, 0, 0) }, uSoft: { value: o.soft ?? 0.03 }, uStep: { value: o.step ?? 0.05 }, uRim: { value: o.rim ?? 0.4 },
      uSpec: { value: o.spec ?? 0 }, uSnow: { value: o.snow ?? 0 }, uGlow: { value: o.glow ?? 0 }, uOpacity: { value: 1 }, map: { value: o.map ?? null }
    }
  });
}

/* Ink outline: the shape pushed out along smoothed normals ("aS"), a touch wider with distance */
export function ink(width = 0.03, sway = false) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, defines: sway ? { SWAY: 1 } : {},
    uniforms: { ...sharedUniforms(), uW: { value: width } },
    vertexShader: `
      attribute vec3 aS; uniform float uW, uTime; varying vec3 vW;
      #include <common>
      #include <skinning_pars_vertex>
      void main(){
        vec3 transformed = position, objectNormal = aS;
        #ifdef USE_SKINNING
          #include <skinbase_vertex>
          #include <skinnormal_vertex>
          #include <skinning_vertex>
        #endif
        vec4 p = vec4(transformed,1.0); vec3 n = objectNormal;
        #ifdef USE_INSTANCING
          p = instanceMatrix*p; n = mat3(instanceMatrix)*n;
        #endif
        vec4 w = modelMatrix*p;
        #ifdef SWAY
          float k = position.y*position.y*.0016; w.x += sin(uTime*1.3 + w.z*.3)*k; w.z += cos(uTime*1.1 + w.x*.3)*k;
        #endif
        n = normalize(mat3(modelMatrix)*n);
        float d = distance(cameraPosition, w.xyz);
        w.xyz += n*uW*(.55 + min(d,90.0)*.028);
        vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: `${LIGHT_GLSL} varying vec3 vW; void main(){
  #ifdef SWAY
  { // a tree between the camera and the rider thins out so you never lose sight of yourself
    vec3 rp = uRider + vec3(0.0,.9,0.0) - cameraPosition, wp = vW - cameraPosition; float L = length(rp), a = dot(wp, rp)/L;
    float off = length(wp - rp/L*a), k = (1.0-smoothstep(.55,1.5,off)) * smoothstep(L+.2,L-.8,a) + (1.0-smoothstep(1.2,3.2,length(wp)));
    if(k*.86 > fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))))) discard;
  }
  #endif
 gl_FragColor = vec4(haze(vec3(.012,.014,.035), vW), 1.0); }`
  });
}
/* smoothed normals for outlines: corners that share a position share a normal */
export function withInk(g) {
  if (g.attributes.aS) return g;
  const p = g.attributes.position, n = g.attributes.normal, m = new Map(), s = new Float32Array(p.count * 3);
  const key = i => `${Math.round(p.getX(i) * 500)},${Math.round(p.getY(i) * 500)},${Math.round(p.getZ(i) * 500)}`;
  for (let i = 0; i < p.count; i++) { const k = key(i), a = m.get(k) || [0, 0, 0]; a[0] += n.getX(i); a[1] += n.getY(i); a[2] += n.getZ(i); m.set(k, a); }
  for (let i = 0; i < p.count; i++) { const a = m.get(key(i)), l = Math.hypot(...a) || 1; s[i * 3] = a[0] / l; s[i * 3 + 1] = a[1] / l; s[i * 3 + 2] = a[2] / l; }
  g.setAttribute('aS', new THREE.BufferAttribute(s, 3)); return g;
}

/* ---------- Sky ---------- */
const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: true,
  uniforms: { uTime: U.uTime, uSun: U.uSun, uSunCol: U.uSunCol, uTop: U.uSkyTop, uMid: U.uSkyMid, uLow: U.uSkyLow, uNoise: U.uNoise, uFogCol: U.uFogCol, uFogSun: U.uFogSun },
  vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix*mat4(mat3(viewMatrix))*vec4(position*10.0,1.0); gl_Position = p.xyww; }`,
  fragmentShader: `
    varying vec3 vD; uniform vec3 uSun,uSunCol,uTop,uMid,uLow,uFogCol,uFogSun; uniform float uTime; uniform sampler2D uNoise;
    float h(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
    void main(){
      vec3 d = normalize(vD); float y = max(d.y,0.0), s = max(dot(d,uSun),0.0);
      float toward = pow(max(dot(normalize(d.xz+1e-4), normalize(uSun.xz)),0.0),2.0);
      vec3 low = mix(mix(uFogCol,uLow,.45), uLow*1.12, toward);
      vec3 c = mix(low, uMid, smoothstep(.0,.34,y)); c = mix(c, uTop, smoothstep(.18,.85,y));
      c = mix(mix(uFogCol,uFogSun,pow(s,5.0)*.85), c, smoothstep(-.02,.07,d.y));
      // long streaks of cloud, lit from below by the sun
      if(d.y > .015){
        vec2 u = d.xz/(d.y+.16); vec2 w = vec2(uTime*.0009,0.0);
        float a = texture2D(uNoise, u*vec2(.052,.12)+w).b*.62 + texture2D(uNoise, u*vec2(.14,.33)-w*1.7).b*.38;
        float k = smoothstep(.50,.74,a)*smoothstep(.015,.13,d.y)*smoothstep(.95,.35,d.y);
        vec3 cc = mix(uMid*.95+uLow*.16, uLow*1.35+uSunCol*.18, pow(s,3.0)*.8+.2*toward);
        c = mix(c, cc, k*.72);
      }
      vec2 g = floor(d.xz/(d.y+.25)*190.0); float r = h(g);
      c += step(.9975,r)*smoothstep(.40,.85,y)*(.35+.3*sin(uTime*2.0+r*900.0))*vec3(.8,.85,1.0);
      c += uSunCol*(smoothstep(.99925,.99965,s)*9.0 + pow(s,420.0)*1.6 + pow(s,40.0)*.16 + pow(s,7.0)*.055);
      gl_FragColor = vec4(c,1.0);
    }`
}));
sky.frustumCulled = false; sky.renderOrder = 10; scene.add(sky);

/* ---------- Far mountains: three ridgelines that sink into the haze ---------- */
export const backdrop = new THREE.Group(); scene.add(backdrop);
{
  let sd = 11; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const ring = (r0, r1, hgt, base, seg, rows, seed) => {
    const off = Array.from({ length: 7 }, () => rnd() * 6.283), pos = [], idx = [];
    const ridge = a => { let v = 0; for (let i = 0; i < 6; i++) { const f = [2, 5, 9, 17, 31, 57][i]; v += (1 - Math.abs(Math.sin(a * f * .5 + off[i] + seed))) * [.42, .34, .26, .17, .09, .05][i]; } return v / 1.33; };
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= seg; i++) {
      const a = i / seg * Math.PI * 2, t = j / rows, k = Math.pow(ridge(a), 1.7);
      const spur = Math.abs(Math.sin(a * 63 + off[2])) * .5 + Math.abs(Math.sin(a * 101 + off[3])) * .35;
      const prof = Math.pow(t, 1.25), y = base + hgt * k * prof - spur * hgt * .11 * Math.sin(t * Math.PI) + (rnd() - .5) * hgt * .018 * (t < 1 ? 1 : .5);
      const r = r0 + (r1 - r0) * t; pos.push(Math.sin(a) * r, y, Math.cos(a) * r);
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + 1, c = a + seg + 1; idx.push(a, b, c, b, c + 1, c); }
    let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g = g.toNonIndexed(); g.computeVertexNormals();
    return g;
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { ...sharedUniforms(), uHaze: { value: 0 }, uH: { value: 200 } },
    vertexShader: `varying vec3 vN,vP,vW; void main(){ vN = normal; vP = position; vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${LIGHT_GLSL} varying vec3 vN,vP,vW; uniform float uHaze,uH;
      void main(){ vec3 N = normalize(vN); if(dot(N,cameraPosition-vW)<0.0) N=-N; float n = texture2D(uNoise, vP.xz*.0011+vP.y*.0016).b;
        float snow = smoothstep(.10,.16, vP.y/uH*.42 + abs(N.y)*.42 + (n-.5)*.62 - .16);
        float lit = smoothstep(-.02,.06,dot(N,uSun)+(n-.5)*.15);
        vec3 a = mix(vec3(.15,.13,.24),vec3(.80,.80,.92),snow), s = mix(vec3(.075,.08,.19),vec3(.24,.27,.53),snow);
        vec3 c = mix(s,a*uSunCol,lit); vec3 v = normalize(vW-cameraPosition); float g = pow(max(dot(v,uSun),0.0),5.0);
        float low = smoothstep(uH*.55,-30.0,vP.y);
        gl_FragColor = vec4(mix(c, mix(uFogCol,uFogSun,g*.85), clamp(uHaze+low*.55,0.0,1.0)),1.0); }`
  });
  [[620, 760, 250, -170, 300, 7, .3, 1], [900, 1150, 430, -170, 280, 7, .52, 2], [1350, 1700, 640, -170, 240, 6, .70, 3]].forEach(([a, b, h, y, s, r, hz, sd2]) => {
    const m = mat.clone(); for (const k of shared) m.uniforms[k] = U[k]; m.uniforms.uHaze.value = hz; m.uniforms.uH.value = h;
    const mesh = new THREE.Mesh(ring(a, b, h, y, s, r, sd2), m); mesh.frustumCulled = false; mesh.renderOrder = 5; backdrop.add(mesh);
  });
}

/* ---------- Sun shadows: a sharp close cascade and a wide one ---------- */
const casterMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  vertexShader: `
    #include <common>
    #include <skinning_pars_vertex>
    void main(){ vec3 transformed = position;
      #ifdef USE_SKINNING
        #include <skinbase_vertex>
        #include <skinning_vertex>
      #endif
      vec4 p = vec4(transformed,1.0);
      #ifdef USE_INSTANCING
        p = instanceMatrix*p;
      #endif
      gl_Position = projectionMatrix*modelViewMatrix*p; }`,
  fragmentShader: `void main(){ gl_FragColor = vec4(1.0); }`
});
export const CAST = 1;                                        // objects that cast shadows also live on this layer
export const casts = o => { o.layers.enable(CAST); return o; };
const BIAS = new THREE.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1);
let cascades = [];
function makeCascades() {
  cascades.forEach(c => { c.rt.depthTexture.dispose(); c.rt.dispose(); });
  const SIZE = quality.shadow, was = renderer.getRenderTarget();
  cascades = [[quality.cascades > 1 ? 20 : 34, 0], [115, 1]].map(([half, i]) => {
    const S = i < quality.cascades ? SIZE : 4, dt = new THREE.DepthTexture(S, S); dt.compareFunction = THREE.LessEqualCompare; dt.minFilter = dt.magFilter = THREE.LinearFilter; dt.type = THREE.UnsignedIntType;
    const rt = new THREE.WebGLRenderTarget(S, S, { depthTexture: dt });
    const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 520); cam.layers.set(CAST);
    U[i ? 'uSh1' : 'uSh0'].value = dt;
    return { rt, cam, half, m: i ? U.uShM1.value : U.uShM0.value, stale: 0 };
  });
  // every map must exist on the GPU, even one that is never drawn, or nothing lit draws at all
  cascades.forEach(c => { renderer.setRenderTarget(c.rt); renderer.clear(); }); renderer.setRenderTarget(was);
  U.uShPx.value = 1 / SIZE; U.uShOn.value = quality.cascades;
}
const _f = new V3(), _r = new V3(), _u = new V3(), _c = new V3();
function renderShadows(focus, heading, frame) {
  const old = { t: renderer.getRenderTarget() };
  scene.overrideMaterial = casterMat; sky.visible = backdrop.visible = false;
  for (let i = 0; i < quality.cascades; i++) {
    const c = cascades[i]; if (i && frame % 2 && !c.first) continue; c.first = false;
    const ahead = i ? 78 : 9;
    _c.set(focus.x + Math.sin(heading) * ahead, focus.y - (i ? ahead * .22 : 0), focus.z + Math.cos(heading) * ahead);
    _f.copy(U.uSun.value).negate(); _r.crossVectors(_f, new V3(0, 1, 0)).normalize(); _u.crossVectors(_r, _f);
    // move in whole texels so shadow edges don't crawl
    const px = c.half * 2 / quality.shadow, a = Math.round(_c.dot(_r) / px) * px, b = Math.round(_c.dot(_u) / px) * px, d = _c.dot(_f);
    _c.set(0, 0, 0).addScaledVector(_r, a).addScaledVector(_u, b).addScaledVector(_f, d);
    c.cam.position.copy(_c).addScaledVector(_f, -260); c.cam.up.copy(_u); c.cam.lookAt(_c); c.cam.updateMatrixWorld(true); c.cam.updateProjectionMatrix();
    c.m.multiplyMatrices(BIAS, c.cam.projectionMatrix).multiply(c.cam.matrixWorldInverse);
    c.m.elements[14] -= i ? .0009 : .00022;
    renderer.setRenderTarget(c.rt); renderer.clear(true, true, false); renderer.render(scene, c.cam);
  }
  scene.overrideMaterial = null; sky.visible = backdrop.visible = true; renderer.setRenderTarget(old.t);
}

/* ---------- Final picture ---------- */
const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const pCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), pScene = new THREE.Scene(), pMesh = new THREE.Mesh(tri); pMesh.frustumCulled = false; pScene.add(pMesh);
const PV = `varying vec2 v; void main(){ v = position.xy*.5+.5; gl_Position = vec4(position.xy,0.0,1.0); }`;
const pass = (u, f) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: PV, fragmentShader: f, depthTest: false, depthWrite: false });
const down = pass({ t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } }, `
  varying vec2 v; uniform sampler2D t; uniform vec2 px; uniform float first;
  vec3 s(float x,float y){ return min(texture2D(t, v+vec2(x,y)*px).rgb, vec3(12.0)); }
  void main(){ vec3 c = s(0.,0.)*.25 + (s(-1.,-1.)+s(1.,-1.)+s(-1.,1.)+s(1.,1.))*.125 + (s(-2.,0.)+s(2.,0.)+s(0.,2.)+s(0.,-2.))*.0625;
    if(first>.5){ float l = max(c.r,max(c.g,c.b)); c *= smoothstep(.92,1.7,l); } gl_FragColor = vec4(c,1.0); }`);
const up = pass({ t: { value: null }, b: { value: null }, px: { value: new THREE.Vector2() } }, `
  varying vec2 v; uniform sampler2D t,b; uniform vec2 px;
  void main(){ vec3 c = vec3(0.0); for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) c += texture2D(t, v+vec2(x,y)*px).rgb*float((2-abs(x))*(2-abs(y)));
    gl_FragColor = vec4(texture2D(b,v).rgb + c/16.0*.85, 1.0); }`);
const final = pass({
  t: { value: null }, b: { value: null }, m: { value: null }, asp: { value: 1 }, blur: { value: 0 }, fish: { value: 0 }, sun: { value: new THREE.Vector3() }, time: { value: 0 }, tricky: { value: 0 }, res: { value: new THREE.Vector2() }
}, `
  varying vec2 v; uniform sampler2D t,b,m; uniform float asp,blur,fish,time,tricky; uniform vec3 sun; uniform vec2 res;
  float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
  vec3 tone(vec3 c){ // gentle shoulder that keeps hue
    float x = min(c.r,min(c.g,c.b)), o = x<.08 ? x-6.25*x*x : .04; c -= o; float p = max(c.r,max(c.g,c.b)); const float s=.70; if(p<s) return c;
    float d=1.0-s, n=1.0-d*d/(p+d-s); c *= n/p; float g=1.0-1.0/(.18*(p-n)+1.0); return mix(c,vec3(n),g); }
  void main(){
    vec2 a = vec2(asp,1.0), q = (v-.5)*a; float R = dot(.5*a,.5*a);
    vec2 uv = .5 + q*((1.0-fish)+fish*dot(q,q)/R)/a;
    vec3 c;
    if(blur > .01){ // speed: the edges of the picture smear outward, the rider stays sharp
      vec2 dir = uv-vec2(.5,.46); float k = smoothstep(.16,.75,length(dir*a))*blur*.075; float j = h(gl_FragCoord.xy)*.9; c = vec3(0.0);
      for(int i=0;i<8;i++) c += texture2D(t, uv-dir*k*(float(i)+j)/8.0).rgb; c /= 8.0;
    } else c = texture2D(t,uv).rgb;
    c += texture2D(b,uv).rgb*.17;
    if(sun.z > .0){ // shafts of low light
      vec2 st = (sun.xy-uv)/22.0; vec2 p = uv; vec3 s = vec3(0.0); float w = 1.0; p += st*h(gl_FragCoord.xy+3.0)*.6;
      for(int i=0;i<22;i++){ s += texture2D(m, clamp(p,0.0,1.0)).rgb*w; w *= .93; p += st; }
      c += s*vec3(1.0,.78,.62)*.0105*sun.z*smoothstep(1.1,.1,length((sun.xy-uv)*a));
    }
    c *= 1.04; c = tone(c);
    float l = dot(c,vec3(.2126,.7152,.0722)); c = mix(vec3(l),c,1.10); c = mix(c, c*vec3(.93,.97,1.10)+vec3(.0,.002,.010), 1.0-smoothstep(.0,.5,l));
    c = mix(c, c*vec3(1.10,.98,1.06), tricky*smoothstep(.2,.8,length(q))); 
    c *= 1.0 - .30*smoothstep(.45,1.05,length(q)); 
    c = clamp(c,0.0,1.0); c = mix(12.92*c, 1.055*pow(c,vec3(1.0/2.4))-.055, step(.0031308,c));
    gl_FragColor = vec4(c + (h(gl_FragCoord.xy+fract(time))-.5)/255.0, 1.0);
  }`);
let rt = null, mips = [];
export const view = { pr: 1, prMax: 1, h: 720 };
function freeTargets() { if (rt) { rt.depthTexture && rt.depthTexture.dispose(); rt.dispose(); } mips.forEach(m => { m.d.dispose(); m.u.dispose(); }); mips = []; }
export function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(view.pr); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  const s = renderer.getDrawingBufferSize(new THREE.Vector2()); view.h = s.y; freeTargets();
  const type = HDR ? THREE.HalfFloatType : THREE.UnsignedByteType, opt = { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
  rt = new THREE.WebGLRenderTarget(s.x, s.y, { ...opt, depthBuffer: true, samples: quality.msaa });
  for (let i = 0, x = s.x >> 1, y = s.y >> 1; i < 6 && x > 8 && y > 8; i++, x >>= 1, y >>= 1) mips.push({ d: new THREE.WebGLRenderTarget(x, y, opt), u: new THREE.WebGLRenderTarget(x, y, opt), x, y });
  final.uniforms.asp.value = w / h; final.uniforms.res.value.copy(s);
}
export function setQuality(name) {
  Object.assign(quality, TIERS[name], { name });
  view.prMax = Math.min(window.devicePixelRatio || 1, quality.pr); view.pr = view.prMax;
  makeCascades(); cascades.forEach(c => c.first = true); resize();
}
function draw(mat, target) { pMesh.material = mat; renderer.setRenderTarget(target); renderer.render(pScene, pCam); }
const _s = new V3(); let frameNo = 0;
export function present({ focus, heading, speed, fish, tricky }) {
  frameNo++;
  scene.updateMatrixWorld(); camera.updateMatrixWorld();
  if (quality.cascades) renderShadows(focus, heading, frameNo);
  renderer.setRenderTarget(rt); renderer.clear(true, true, false); renderer.render(scene, camera);
  // glow: shrink the bright parts step by step, then add them back up
  let src = rt.texture, sx = rt.width, sy = rt.height;
  mips.forEach((m, i) => { down.uniforms.t.value = src; down.uniforms.px.value.set(1 / sx, 1 / sy); down.uniforms.first.value = i ? 0 : 1; draw(down, m.d); src = m.d.texture; sx = m.x; sy = m.y; });
  let acc = mips[mips.length - 1].d.texture;
  for (let i = mips.length - 2; i >= 0; i--) { up.uniforms.t.value = acc; up.uniforms.b.value = mips[i].d.texture; up.uniforms.px.value.set(1 / mips[i + 1].x, 1 / mips[i + 1].y); draw(up, mips[i].u); acc = mips[i].u.texture; }
  const f = final.uniforms;
  _s.copy(U.uSun.value).multiplyScalar(1000).add(camera.position).project(camera);
  const front = U.uSun.value.dot(camera.getWorldDirection(_c)) > 0, off = Math.max(Math.abs(_s.x), Math.abs(_s.y));
  f.sun.value.set(_s.x * .5 + .5, _s.y * .5 + .5, quality.shafts && front ? Math.max(0, 1 - Math.max(0, off - .8) / .8) : 0);
  f.t.value = rt.texture; f.b.value = acc; f.m.value = mips[2].d.texture; f.blur.value = quality.blur ? speed : 0; f.fish.value = fish; f.tricky.value = tricky; f.time.value = U.uTime.value % 10;
  draw(final, null);
}
