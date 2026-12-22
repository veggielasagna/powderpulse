// Powder Pulse: ride physics, tricks, scoring, music and menus. Drawing lives in gfx, course, rider and fx.
import * as THREE from 'three';
import { G, W, course, genCourse, groundH, railAt, titleCourse, titlePath } from './world.js';
import { renderer, camera, backdrop, U, view, quality, present, resize, setMood, setQuality } from './gfx.js';
import { buildCourse, stream, buildGems, setGem, gemsDirty } from './course.js';
import * as rider from './rider.js';
import * as FX from './fx.js';
const tmpV = new THREE.Vector3();

// Any error shows as a small note (and goes to the Xbox log), so a problem never looks like a frozen screen.
let lastErr = '';
function reportError(msg){
  msg = String(msg || 'Unknown error').split('\n')[0].slice(0, 220);
  if(msg === lastErr) return; lastErr = msg;
  try{ const n = document.getElementById('errNote'); n.textContent = 'Something went wrong: ' + msg; n.hidden = false; }catch(e){}
  try{ if(window.chrome && window.chrome.webview) window.chrome.webview.postMessage(JSON.stringify({ type:'log', text:'ERROR ' + msg })); }catch(e){}
}
window.addEventListener('error', e => reportError(e.error ? (e.error.message || e.error) : e.message));
window.addEventListener('unhandledrejection', e => reportError(e.reason && (e.reason.message || e.reason)));
const $ = id => document.getElementById(id);
const clamp = (v,a,b) => Math.max(a, Math.min(b, v));
const lerp = (a,b,t) => a + (b-a)*t;
const TAU = Math.PI*2;
const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
function store(k, v){ try{ if(v===undefined) return localStorage.getItem(k); localStorage.setItem(k, v); }catch(e){ return null; } }

/* ---------- Reactive music engine ---------- */
const Music = {
  ctx:null, el:null, tracks:[], idx:0, source:'DEMO TRACK', demoUrl:null,
  rate:1, rateTarget:1, levels:new Uint8Array(32), fx:{lp:20000,hp:20,wet:0.1,bass:0},
  async ensure(){
    if(this.ctx){ if(this.ctx.state==='suspended') await this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = this.ctx = new AC();
    const el = this.el = new Audio();
    el.crossOrigin = 'anonymous'; el.preload = 'auto';
    el.preservesPitch = false; el.mozPreservesPitch = false; el.webkitPreservesPitch = false;
    el.addEventListener('ended', () => this.next());
    el.addEventListener('error', () => {
      const t = this.tracks[this.idx] || {}, code = el.error ? el.error.code : '?';
      hostLog(`Couldn't play "${t.title}" (media error ${code})`);
      if(this.tracks.length > 1){ clearTimeout(this.errT); this.errT = setTimeout(() => this.next(), 700); }
    });
    const src = ctx.createMediaElementSource(el);
    this.bassF = ctx.createBiquadFilter(); this.bassF.type='lowshelf'; this.bassF.frequency.value=110;
    this.lp = ctx.createBiquadFilter(); this.lp.type='lowpass'; this.lp.Q.value=0.9; this.lp.frequency.value=20000;
    this.hp = ctx.createBiquadFilter(); this.hp.type='highpass'; this.hp.frequency.value=20;
    this.duck = ctx.createGain();
    this.dry = ctx.createGain(); this.wet = ctx.createGain(); this.wet.gain.value=0.1;
    this.conv = ctx.createConvolver(); this.conv.buffer = this.impulse(2.6);
    this.comp = ctx.createDynamicsCompressor(); this.comp.threshold.value=-14; this.comp.ratio.value=3;
    this.master = ctx.createGain(); this.master.gain.value=0.9;
    this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 64; this.analyser.smoothingTimeConstant = 0.7;
    src.connect(this.bassF).connect(this.lp).connect(this.hp).connect(this.duck);
    this.duck.connect(this.dry).connect(this.comp);
    this.duck.connect(this.conv).connect(this.wet).connect(this.comp);
    this.comp.connect(this.master).connect(this.analyser).connect(ctx.destination);
    if(!this.tracks.length) await this.useDemo();
  },
  impulse(sec){
    const ctx=this.ctx, len=Math.floor(ctx.sampleRate*sec), b=ctx.createBuffer(2,len,ctx.sampleRate);
    for(let c=0;c<2;c++){ const d=b.getChannelData(c); for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/len,3.2); }
    return b;
  },
  async useDemo(){
    setStatus('Mixing the demo track…');
    if(!this.demoUrl) this.demoUrl = URL.createObjectURL(await renderDemo());
    this.setTracks([{ title:'Powder Pulse demo loop', url:this.demoUrl, loop:true }], 'DEMO TRACK', true);
    setStatus('');
  },
  setTracks(list, label, now=false){
    if(!list.length){ setStatus('No playable songs found there.'); return; }
    this.tracks = list; this.source = label;
    $('srcLbl').textContent = label.replace(' · SHUFFLED','');
    $('queueLbl').textContent = `Up next: ${label} · ${list.length.toLocaleString()} ${list.length===1?'song':'songs'}`;
    if(this.playing && this.el && !this.el.paused && !now){ this.idx = -1; return; }   // current song finishes first
    this.idx = 0;
    if(this.playing) this.play();
  },
  play(){
    if(!this.el || !this.tracks.length) return;
    const t = this.tracks[this.idx % this.tracks.length];
    this.el.loop = !!t.loop; this.el.src = t.url; this.playing = true;
    this.el.play().catch(()=>{});
    $('npLbl').textContent = t.title;
    this.prefetchNext();
  },
  prefetchNext(){
    try{
      if(!bridge || this.tracks.length < 2) return;
      const nx = this.tracks[(this.idx + 1) % this.tracks.length];
      if(!nx || !nx.url || nx.url.indexOf('/nas?u=') < 0) return;
      bridge.postMessage(JSON.stringify({ type:'music.prefetch', u: new URL(nx.url).searchParams.get('u') }));
    }catch(e){}
  },
  next(){ if(!this.tracks.length) return; this.idx = (this.idx+1) % this.tracks.length; this.play(); },
  prev(){ if(!this.tracks.length) return; this.idx = (this.idx-1+this.tracks.length) % this.tracks.length; this.play(); },
  // only schedule automation when a target really changes; per-frame calls pile up events in the audio thread
  set(param, v, tc=0.08){
    const last = param._ppLast;
    if(last !== undefined && Math.abs(v - last) <= Math.max(0.5, Math.abs(last)*0.015)) return;
    param._ppLast = v; param.setTargetAtTime(v, this.ctx.currentTime, tc);
  },
  land(clean){
    if(!this.ctx || !clean) return;
    const t = this.ctx.currentTime;
    this.lp.frequency.cancelScheduledValues(t); this.lp.frequency.setValueAtTime(18000, t);
    this.bassF.gain.cancelScheduledValues(t); this.bassF.gain.setValueAtTime(this.fx.bass+9, t);
    this.duck.gain.cancelScheduledValues(t); this.duck.gain.setValueAtTime(1.15, t);
    this.lp.frequency._ppLast = this.bassF.gain._ppLast = this.duck.gain._ppLast = undefined;
    this.landKick = 0.35;
  },
  crash(){ this.rateTarget = 0.3; this.crashT = 0.7; },
  chime(){
    if(!this.ctx) return;
    const ctx=this.ctx, t=ctx.currentTime, notes=[69,72,74,76,79,81,84];
    const o=ctx.createOscillator(), g=ctx.createGain();
    o.type='triangle'; o.frequency.value = 440*Math.pow(2,(notes[(Math.random()*notes.length)|0]-69)/12);
    g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(0.12,t+0.01); g.gain.exponentialRampToValueAtTime(0.0001,t+0.35);
    o.connect(g).connect(this.comp); o.start(t); o.stop(t+0.4);
  },
  update(dt, s){
    if(!this.ctx) return;
    let lp, hp, wet, duck = 1, bass = Math.min(s.combo*1.6, 9) * (s.bassPow ? 1.6 : 1) + (s.tricky ? 4 : 0);
    if(s.mode === 'ride'){
      hp = 25 + s.alt*s.alt*520;
      wet = 0.07 + s.alt*0.28;
      if(s.air){ const k = clamp(s.airT/0.6, 0, 1); lp = lerp(4000, 650, k); wet += 0.35*k; duck = lerp(1, 0.72, k); }
      else lp = 900 + Math.pow(s.speedN, 1.4)*18500;
    } else if(s.mode === 'crash'){ lp = 380; hp = 30; wet = 0.45; duck = 0.85; }
    else if(s.mode === 'pause'){ lp = 650; hp = 40; wet = 0.3; duck = 0.7; bass = 0; }
    else { lp = 1700; hp = 60; wet = 0.42; duck = 0.85; bass = 0; }
    if(this.landKick > 0){ this.landKick -= dt; }
    else {
      this.set(this.lp.frequency, lp, s.air ? 0.12 : 0.15);
      this.set(this.bassF.gain, bass, 0.25);
      this.set(this.duck.gain, duck, 0.1);
    }
    this.set(this.hp.frequency, hp, 0.3);
    this.set(this.wet.gain, wet, 0.2);
    this.set(this.dry.gain, 1 - wet*0.45, 0.2);
    if(this.crashT > 0){ this.crashT -= dt; if(this.crashT <= 0) this.rateTarget = 1; }
    this.rate = lerp(this.rate, this.rateTarget, 1 - Math.exp(-dt*(this.rateTarget<1?5:2.2)));
    if(this.el){ const r = clamp(this.rate, 0.25, 1.2); if(Math.abs(this.el.playbackRate - r) > 0.005) this.el.playbackRate = r; }
    this.fx = { lp, hp, wet, bass };
    this.analyser.getByteFrequencyData(this.levels);
  },
  bassLevel(){ if(!this.ctx) return 0; const l=this.levels; return (l[1]+l[2]+l[3])/765; }
};

async function renderDemo(){
  const sr = 32000, bpm = 124, beat = 60/bpm, bars = 8, dur = bars*4*beat;
  const oc = new OfflineAudioContext(2, Math.ceil(sr*dur), sr);
  const comp = oc.createDynamicsCompressor(); comp.connect(oc.destination);
  const mg = oc.createGain(); mg.gain.value = 0.75; mg.connect(comp);
  const noise = oc.createBuffer(1, sr, sr); { const d=noise.getChannelData(0); for(let i=0;i<sr;i++) d[i]=Math.random()*2-1; }
  const mtof = m => 440*Math.pow(2,(m-69)/12);
  const kick = t => { const o=oc.createOscillator(), g=oc.createGain(); o.frequency.setValueAtTime(160,t); o.frequency.exponentialRampToValueAtTime(42,t+0.12); g.gain.setValueAtTime(1,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.34); o.connect(g).connect(mg); o.start(t); o.stop(t+0.36); };
  const nz = (t,type,f,v,d,q=0.7) => { const s=oc.createBufferSource(); s.buffer=noise; const fl=oc.createBiquadFilter(); fl.type=type; fl.frequency.value=f; fl.Q.value=q; const g=oc.createGain(); g.gain.setValueAtTime(v,t); g.gain.exponentialRampToValueAtTime(0.001,t+d); s.connect(fl).connect(g).connect(mg); s.start(t, Math.random()*0.5); s.stop(t+d+0.02); };
  const tone = (t,type,f,v,d,lpf,a=0.005) => { const o=oc.createOscillator(); o.type=type; o.frequency.value=f; const fl=oc.createBiquadFilter(); fl.type='lowpass'; fl.frequency.value=lpf; fl.Q.value=4; const g=oc.createGain(); g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(v,t+a); g.gain.exponentialRampToValueAtTime(0.0001,t+d); o.connect(fl).connect(g).connect(mg); o.start(t); o.stop(t+d+0.02); return o; };
  const chords = [[57,60,64],[53,57,60],[48,52,55],[55,59,62]];
  for(let bar=0; bar<bars; bar++){
    const c = chords[bar%4], t0 = bar*4*beat;
    for(const n of c) for(const det of [-7,7]){ const o = tone(t0,'sawtooth',mtof(n),0.035,4*beat,1500,0.25); o.detune.value = det; }
    const pat = [0,0,12,0,0,12,7,0];
    for(let i=0;i<8;i++) tone(t0+i*beat/2,'sawtooth',mtof(c[0]-24+pat[i]),0.22,beat*0.45,520);
    for(let b=0;b<4;b++){
      const tb = t0+b*beat; kick(tb);
      if(b%2===1) { nz(tb,'bandpass',1900,0.45,0.17); tone(tb,'triangle',190,0.25,0.09,4000); }
      nz(tb+beat/2,'highpass',7500,0.22,0.05); nz(tb+beat/4,'highpass',9000,0.07,0.03); nz(tb+beat*0.75,'highpass',9000,0.07,0.03);
    }
    if(bar>=4) for(let i=0;i<16;i++){ const n = c[i%3]+12+(i%8>=6?12:0); tone(t0+i*beat/4,'square',mtof(n),0.035,beat*0.22,3200); }
  }
  const buf = await oc.startRendering();
  return bufToWav(buf);
}
function bufToWav(buf){
  const ch=buf.numberOfChannels, len=buf.length, sr=buf.sampleRate, ab=new ArrayBuffer(44+len*ch*2), v=new DataView(ab);
  let o=0; const ws=s=>{ for(const c of s) v.setUint8(o++, c.charCodeAt(0)); }, u32=x=>{v.setUint32(o,x,true);o+=4;}, u16=x=>{v.setUint16(o,x,true);o+=2;};
  ws('RIFF'); u32(36+len*ch*2); ws('WAVE'); ws('fmt '); u32(16); u16(1); u16(ch); u32(sr); u32(sr*ch*2); u16(ch*2); u16(16); ws('data'); u32(len*ch*2);
  const chans=[]; for(let c=0;c<ch;c++) chans.push(buf.getChannelData(c));
  for(let i=0;i<len;i++) for(let c=0;c<ch;c++){ const s=clamp(chans[c][i],-1,1); v.setInt16(o, s<0?s*0x8000:s*0x7fff, true); o+=2; }
  return new Blob([ab], {type:'audio/wav'});
}

/* Music sources */
const AUDIO_EXT = /\.(mp3|m4a|aac|flac|ogg|oga|opus|wav|wma)$/i;
function setStatus(t){ $('musicStatus').textContent = t; }
function filesToTracks(files){
  return [...files].filter(f => AUDIO_EXT.test(f.name) || (f.type||'').startsWith('audio/'))
    .sort((a,b)=>(a.webkitRelativePath||a.name).localeCompare(b.webkitRelativePath||b.name))
    .map((f,i) => { const parts = (f.webkitRelativePath||'').split('/'); return { k:'file:'+i+':'+f.name, t: f.name.replace(/\.[^.]+$/,''), l: parts.length > 2 ? parts[parts.length-2] : undefined, src: URL.createObjectURL(f) }; });
}
$('fileIn').addEventListener('change', e => { const s = filesToTracks(e.target.files); if(s.length) setLibrary(s, 'files'); else setStatus('No playable songs found there.'); });
$('folderIn').addEventListener('change', e => { const s = filesToTracks(e.target.files); if(s.length) setLibrary(s, 'files'); else setStatus('No playable songs found there.'); });
const bridge = window.chrome && window.chrome.webview;
let nativePad = null;
function nativeGamepad(){
  if(!nativePad || performance.now() - nativePad.t > 600) return null;
  const b = nativePad.b|0, buttons = [];
  for(let i=0;i<16;i++){ const on = !!(b & (1<<i)); buttons.push({ pressed:on, value: i===7 ? Math.max(on?1:0, nativePad.rt||0) : (on?1:0) }); }
  return { axes:[nativePad.x||0, nativePad.y||0], buttons };
}
if(bridge){
  bridge.addEventListener('message', e => {
    let m = e.data; if(typeof m === 'string'){ try{ m = JSON.parse(m); }catch(_){ return; } }
    if(!m) return;
    if(m.type === 'pad'){ nativePad = m; nativePad.t = performance.now(); return; }
    if(m.type === 'active'){ if(!m.on){ nativePad = null; keys.clear(); if(state === 'ride') togglePause(); } return; }
    if(m.type === 'music.status'){ setStatus(m.text || ''); return; }
    if(m.type === 'music.library' && Array.isArray(m.songs)){
      if(m.part === 0) Lib.incoming = [];
      for(const s of m.songs) Lib.incoming.push(s);
      if(m.last){ const s = Lib.incoming; Lib.incoming = []; setLibrary(s, m.source); }
    }
  });
  $('musicNote').textContent = 'Your NAS music loads by itself. Browse it below and build a playlist. Choose Find my music to look again, for example after plugging in a USB drive.';
  $('btnNas').textContent = 'FIND MY MUSIC';
  $('btnFiles').hidden = true; $('btnFolder').hidden = true; $('urlRow').hidden = true;
} else {
  $('btnNas').hidden = true;
  $('musicNote').textContent = 'Pick songs from a USB drive or this device. On the Xbox build, Find my NAS appears here and pulls your library over DLNA, the same way WMC SX does.';
}
$('btnNas').addEventListener('click', () => { setStatus('Looking for music…'); bridge.postMessage(JSON.stringify({ type:'music.requestLibrary', sources:['dlna','usb'] })); });
if(bridge){ $('srcLbl').textContent = 'FINDING…'; bridge.postMessage(JSON.stringify({ type:'music.requestLibrary', sources:['dlna','usb'], quiet:true })); setTimeout(() => { if($('srcLbl').textContent === 'FINDING…') $('srcLbl').textContent = 'DEMO TRACK'; }, 20000); }
$('btnDemo').addEventListener('click', async () => { if(Music.ctx) await Music.useDemo(); else { Music.tracks=[]; $('srcLbl').textContent='DEMO TRACK'; $('queueLbl').textContent='Up next: demo track'; } });
$('btnFiles').addEventListener('click', () => $('fileIn').click());
$('btnFolder').addEventListener('click', () => $('folderIn').click());
$('btnUrl').addEventListener('click', async () => {
  const u = $('urlIn').value.trim(); if(!u) return;
  try{
    if(/\.m3u8?($|\?)/i.test(u)){
      const txt = await (await fetch(u)).text(), base = new URL(u, location.href);
      const list = txt.split(/\r?\n/).filter(l => l && !l.startsWith('#')).map(l => ({ title: decodeURIComponent(l.split('/').pop()).replace(/\.[^.]+$/,''), url: new URL(l, base).href }));
      Music.setTracks(list, 'PLAYLIST', true);
    } else Music.setTracks([{ title: decodeURIComponent(u.split('/').pop()).replace(/\.[^.]+$/,'') || 'Stream', url:u }], 'STREAM', true);
    setStatus('Added. If it stays silent, that server blocks web playback; the Xbox build streams it directly.');
  }catch(err){ setStatus('Couldn’t reach that address from here. The Xbox build can stream it directly.'); }
});

/* ---------- Music library + playlist ---------- */
const MUSIC_HOST = 'https://music.powderpulse/';
const Lib = { songs:[], source:'', tab:'songs', drill:null, groups:{}, incoming:[] };
const Playlist = {
  list: [], keys: new Set(),
  load(){ try{ this.list = JSON.parse(store('pp_playlist') || '[]') || []; }catch(e){ this.list = []; } this.keys = new Set(this.list.map(s => s.k)); },
  save(){ store('pp_playlist', JSON.stringify(this.list.filter(s => !s.src), (k, v) => k === '_q' ? undefined : v)); $('plCount').textContent = this.list.length; },
  has(s){ return this.keys.has(s.k); },
  toggle(s){ if(this.has(s)){ this.list = this.list.filter(x => x.k !== s.k); this.keys.delete(s.k); } else { this.list.push(s); this.keys.add(s.k); } this.save(); },
  addAll(arr){ for(const s of arr) if(!this.has(s)){ this.list.push(s); this.keys.add(s.k); } this.save(); },
  clear(){ this.list = []; this.keys.clear(); this.save(); }
};
Playlist.load(); $('plCount').textContent = Playlist.list.length;
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const songTitle = s => (s.a ? s.a + ' – ' : '') + s.t;
function songUrl(s){
  if(s.src) return s.src;
  if(s.k.startsWith('usb:')) return MUSIC_HOST + 'usb?i=' + s.k.slice(4);
  return MUSIC_HOST + 'nas?u=' + encodeURIComponent(s.k);
}
const toTrack = s => ({ title: songTitle(s), url: songUrl(s), key: s.k });
function shuffled(arr){ const a = arr.slice(); for(let i=a.length-1;i>0;i--){ const j=(Math.random()*(i+1))|0; [a[i],a[j]]=[a[j],a[i]]; } return a; }
function hostLog(t){ try{ if(bridge) bridge.postMessage(JSON.stringify({ type:'log', text:String(t) })); }catch(e){} }

// One shared collator: calling localeCompare with options sets up a new collator on every
// comparison, which took seconds to sort a 40,000-song library.
const COLLATE = new Intl.Collator(undefined, { sensitivity:'base', numeric:true });
function setLibrary(songs, source){
  const cmp = (x,y) => COLLATE.compare(x||'', y||'');
  for(const s of songs) s._q = (s.t+' '+(s.a||'')+' '+(s.l||'')+' '+(s.g||'')+' '+(s.y||'')).toLowerCase();   // search text, built once
  songs.sort((p,q) => cmp(p.a,q.a) || cmp(p.l,q.l) || ((p.n||0)-(q.n||0)) || cmp(p.t,q.t));
  Lib.songs = songs; Lib.source = source; Lib.groups = {}; Lib.drill = null;
  // playlist entries saved earlier pick up the current address (USB indexes change between sessions)
  const byKey = new Map(songs.map(s => [s.k, s]));
  Playlist.list = Playlist.list.map(s => byKey.get(s.k) || s); Playlist.keys = new Set(Playlist.list.map(s => s.k));
  setStatus(`${songs.length.toLocaleString()} songs ${source === 'nas' ? 'on your NAS' : source === 'usb' ? 'on USB' : 'ready'}.`);
  // pick what plays without cutting off a song that's already playing
  const mode = store('pp_mode') || 'all';
  if(mode === 'playlist' && Playlist.list.length) queueSongs(Playlist.list, 'MY PLAYLIST', shuffleOn, false, 'playlist');
  else queueSongs(songs, 'ALL MY MUSIC', shuffleOn, false, 'all');
  if(!$('scrMusic').hidden) renderLib();
}
let shuffleOn = store('pp_shuffle') !== 'off';
let queueBase = null;            // what's queued, in its own order, so Shuffle can be switched mid-song
function queueSongs(list, label, shuffle, now, mode){
  if(!list.length) return;
  queueBase = { list: list.slice(), label };
  const arr = shuffle ? shuffled(list) : list.slice();
  Music.setTracks(arr.map(toTrack), label + (shuffle ? ' · SHUFFLED' : ''), now);
  if(mode) store('pp_mode', mode);
}
function renderShuffle(){ const b = $('btnShuffle'); b.textContent = shuffleOn ? 'SHUFFLE ON' : 'SHUFFLE OFF'; b.setAttribute('aria-pressed', String(shuffleOn)); }
// Switching shuffle keeps the current song playing and reorders what comes after it
function setShuffle(on){
  shuffleOn = on; store('pp_shuffle', on ? 'on' : 'off'); renderShuffle();
  if(!queueBase) return;
  const cur = Music.tracks[Music.idx] || null, curKey = cur && cur.key;
  const at = curKey ? queueBase.list.findIndex(s => s.k === curKey) : -1;
  let order;
  if(at < 0) order = on ? shuffled(queueBase.list) : queueBase.list.slice();
  else {
    const rest = queueBase.list.slice(at+1).concat(queueBase.list.slice(0, at));
    order = [queueBase.list[at]].concat(on ? shuffled(rest) : rest);
  }
  const playing = Music.playing && Music.el && !Music.el.paused && at >= 0;
  Music.setTracks(order.map(toTrack), queueBase.label + (on ? ' · SHUFFLED' : ''), false);
  if(playing) Music.idx = 0;       // the song that's playing is first in the new order
  setStatus(on ? 'Shuffle on. Upcoming songs are mixed up.' : 'Shuffle off. Songs play in order.');
}
$('btnShuffle').addEventListener('click', () => setShuffle(!shuffleOn));
renderShuffle();
function groupsFor(tab){
  if(Lib.groups[tab]) return Lib.groups[tab];
  const field = { artists:'a', albums:'l', genres:'g', years:'y' }[tab];
  const unknown = { artists:'Unknown artist', albums:'Unknown album', genres:'Unknown genre', years:'Unknown year' }[tab];
  const m = new Map();
  for(const s of Lib.songs){ const k = s[field] || unknown; if(!m.has(k)) m.set(k, []); m.get(k).push(s); }
  let arr = [...m.entries()].map(([name, songs]) => ({ name, songs, sub: tab==='albums' ? (songs[0].a || '') : '' }));
  if(tab === 'years') arr.sort((p,q) => (p.name === unknown) - (q.name === unknown) || (q.name > p.name) - (q.name < p.name));
  else arr.sort((p,q) => COLLATE.compare(p.name, q.name));
  return Lib.groups[tab] = arr;
}
const LIB_LIMIT = 150;
let libRows = [];
function renderLib(){
  const q = $('libSearch').value.trim().toLowerCase();
  const tab = Lib.tab;
  document.querySelectorAll('#libTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  const hit = s => !q || (s._q || (s._q = (s.t+' '+(s.a||'')+' '+(s.l||'')+' '+(s.g||'')+' '+(s.y||'')).toLowerCase())).includes(q);
  let songs = null, groups = null, actions = [];
  if(Lib.drill){ songs = Lib.drill.songs.filter(hit); }
  else if(tab === 'songs') songs = Lib.songs.filter(hit);
  else if(tab === 'playlist') songs = Playlist.list.filter(hit);
  else groups = groupsFor(tab).filter(g => !q || g.name.toLowerCase().includes(q) || g.sub.toLowerCase().includes(q));
  $('libCrumb').textContent = Lib.drill ? Lib.drill.name : '';
  libRows = [];
  let html = '';
  if(!Lib.songs.length && tab !== 'playlist'){
    html = `<button class="lrow note" tabindex="-1">${bridge ? 'Looking for your music… choose Find my music if it doesn\u2019t show up.' : 'Pick songs or a folder to fill your library.'}</button>`;
  } else if(songs){
    songs.slice(0, LIB_LIMIT).forEach((s,i) => {
      libRows.push({ song:s, list:songs, index:i });
      const added = Playlist.has(s), inPl = tab==='playlist' && !Lib.drill;
      const sub = [s.a, s.l, s.y].filter(Boolean).join(' · ');
      html += `<button class="lrow${added && !inPl ? ' added' : ''}" data-r="${libRows.length-1}"><span class="lt">${esc(s.t)}</span><span class="ls">${esc(sub || ' ')}</span><span class="lm">${inPl ? 'REMOVE' : added ? 'ADDED' : '+ ADD'}</span></button>`;
    });
    if(!songs.length) html = `<button class="lrow note" tabindex="-1">${tab==='playlist' && !Lib.drill ? 'Your playlist is empty. Add songs from the other tabs.' : 'No songs match.'}</button>`;
    if(songs.length > LIB_LIMIT) html += `<button class="lrow note" tabindex="-1">Showing ${LIB_LIMIT} of ${songs.length.toLocaleString()}. Search to narrow it down, or use the buttons below for all of them.</button>`;
    const label = currentLabel();
    const mode = tab==='playlist' && !Lib.drill ? 'playlist' : !Lib.drill && !q ? 'all' : 'custom';
    if(songs.length){
      actions.push([tab==='playlist' && !Lib.drill ? 'PLAY PLAYLIST' : 'PLAY', () => { queueSongs(songs, label, shuffleOn, true, mode); afterQueue(); }, 'primary']);
      if(!(tab==='playlist' && !Lib.drill)) actions.push([`ADD ${songs.length > 1 ? 'ALL ' + songs.length.toLocaleString() : 'IT'} TO PLAYLIST`, () => { Playlist.addAll(songs); renderLib(); setStatus(`Playlist has ${Playlist.list.length} songs.`); }]);
      else actions.push(['CLEAR PLAYLIST', clearPlaylist]);
    }
  } else {
    groups.slice(0, LIB_LIMIT).forEach(g => {
      libRows.push({ group:g });
      html += `<button class="lrow" data-r="${libRows.length-1}"><span class="lt">${esc(g.name)}</span><span class="ls">${esc([g.sub, g.songs.length + (g.songs.length===1?' song':' songs')].filter(Boolean).join(' · '))}</span><span class="lm">OPEN</span></button>`;
    });
    if(!groups.length) html = `<button class="lrow note" tabindex="-1">Nothing matches.</button>`;
    if(groups.length > LIB_LIMIT) html += `<button class="lrow note" tabindex="-1">Showing ${LIB_LIMIT} of ${groups.length.toLocaleString()}. Search to narrow it down.</button>`;
  }
  $('libList').innerHTML = html;
  $('libActions').innerHTML = '';
  actions.forEach(([t, fn, cls]) => { const b = document.createElement('button'); b.textContent = t; if(cls) b.className = cls; b.addEventListener('click', fn); $('libActions').appendChild(b); });
  $('libKeys').hidden = !libRows.length;
  focusMenu(true);
}
let clearArmed = 0;
function clearPlaylist(){
  if(performance.now() - clearArmed > 2500){ clearArmed = performance.now(); setStatus('Press Clear playlist again to empty it.'); return; }
  Playlist.clear(); clearArmed = 0; setStatus('Playlist cleared.'); renderLib();
}
function afterQueue(){ setStatus(`Up next: ${Music.source}`); }
function libActivate(el, playNow){
  const r = libRows[+el.dataset.r]; if(!r) return;
  if(r.group){
    if(playNow){ queueSongs(r.group.songs, labelFor(r.group.name), shuffleOn, true, 'custom'); afterQueue(); return; }
    Lib.drill = { name:r.group.name, songs:r.group.songs, label:labelFor(r.group.name) }; $('libSearch').value = ''; menuEl = null; renderLib(); $('libList').scrollTop = 0; { const rows = focusables().filter(isRow); if(rows.length) setFocus(rows[0]); } return;
  }
  if(playNow){
    // play this song now; the rest follows in order, or mixed up when Shuffle is on
    const rest = r.list.slice(r.index+1).concat(r.list.slice(0, r.index));
    queueBase = { list: [r.song].concat(rest), label: currentLabel() };
    const order = [r.song].concat(shuffleOn ? shuffled(rest) : rest);
    Music.setTracks(order.map(toTrack), currentLabel() + (shuffleOn ? ' · SHUFFLED' : ''), true);
    afterQueue(); return;
  }
  Playlist.toggle(r.song);
  const added = Playlist.has(r.song), inPl = Lib.tab==='playlist' && !Lib.drill;
  if(inPl){ renderLib(); return; }
  el.classList.toggle('added', added); el.querySelector('.lm').textContent = added ? 'ADDED' : '+ ADD';
}
function currentLabel(){
  const q = $('libSearch').value.trim();
  return Lib.drill ? Lib.drill.label : Lib.tab==='playlist' ? 'MY PLAYLIST' : q ? 'SEARCH: ' + q.toUpperCase() : 'ALL MY MUSIC';
}
function labelFor(name){ const t = { artists:'ARTIST', albums:'ALBUM', genres:'GENRE', years:'YEAR' }[Lib.tab] || ''; return (t ? t + ': ' : '') + name.toUpperCase(); }
function libBack(){
  if(Lib.drill){ Lib.drill = null; menuEl = null; renderLib(); { const rows = focusables().filter(isRow); if(rows.length) setFocus(rows[0]); } return true; }
  return false;
}
$('libTabs').addEventListener('click', e => { const b = e.target.closest('button'); if(!b) return; Lib.tab = b.dataset.tab; Lib.drill = null; $('libSearch').value=''; renderLib(); });
$('libList').addEventListener('click', e => { const b = e.target.closest('.lrow'); if(b && b.dataset.r) libActivate(b, false); });
$('libList').addEventListener('dblclick', e => { const b = e.target.closest('.lrow'); if(b && b.dataset.r) libActivate(b, true); });
$('libSearch').addEventListener('input', () => { Lib.drill = Lib.drill && $('libSearch').value ? Lib.drill : Lib.drill; renderLib(); });

/* ---------- Power-ups ---------- */
const POWERS = {
  double: { name:'Double Jump', desc:'One extra jump in mid-air.', ico:'M10 30h18M14 22h10M19 6v12M13 12l6-6 6 6' },
  whirl:  { name:'Whirlwind', desc:'Spin and flip 35% faster.', ico:'M19 6a13 13 0 1 1-12 8M7 6v8h8' },
  magnet: { name:'Snow Magnet', desc:'Crystals drift to you from farther away.', ico:'M9 8v12a10 10 0 0 0 20 0V8M9 8h6M23 8h6' },
  moon:   { name:'Moon Boots', desc:'Floatier air. Gravity drops 20%.', ico:'M26 8a12 12 0 1 0 4 16A10 10 0 0 1 26 8z' },
  turbo:  { name:'Turbo Tuck', desc:'Top speed +12% when you tuck.', ico:'M6 26l10-10-4-4 14-6-6 14-4-4-10 10z' },
  heart:  { name:'Extra Layer', desc:'+1 max heart and a full heal.', ico:'M19 31L7 19a7 7 0 0 1 12-9 7 7 0 0 1 12 9z' },
  soft:   { name:'Soft Landing', desc:'Sloppy landings forgiven more.', ico:'M5 24c6 0 8-6 14-6s8 6 14 6M10 12l9 6 9-6' },
  bass:   { name:'Bass Drop', desc:'Combo bass hits harder. ×1.25 score at combo 3+.', ico:'M6 19h4l4-9 5 18 5-14 3 5h7' },
  shield: { name:'Tree Hugger', desc:'Shrug off the first tree you hit each peak.', ico:'M19 5l12 5v8c0 8-5 13-12 15C12 31 7 26 7 18v-8z' },
};
function powerSvg(k){ return `<svg class="ico" viewBox="0 0 38 38" fill="none" stroke="#8fc9d8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${POWERS[k].ico}"/></svg>`; }

/* ---------- Game state ---------- */
const P = { x:0, y:0, z:0, vy:0, heading:0, speed:0, grounded:true, airT:0, spin:0, spinStart:0, spinVel:0, flip:0, flipVel:0, squash:0, squashV:0, press:null, pressT:0, pressSpin0:0, spinTarget:null,
  bt:null, btDone:[], grind:null, grindT:0, lastRail:null, railCool:0, bal:0, balV:0, manual:null, manualT:0, pushT:0, camSide:0, jumpsLeft:0, pitch:0, lean:0, leanV:0, crashT:0, invuln:0, shield:0, groundT:0, popped:false, bigAir:false, grab:null, grabT:0, grabName:null, tumble:new THREE.Vector3() };
let state = 'title';
let run = { mode:'run', peak:1, score:0, hearts:3, maxHearts:3, powers:{}, combo:0 };
let timeScale = 1;
let best = +(store('pp_best')||0), bestPeak = +(store('pp_bestPeak')||0);
let camYaw = 0, orbitT = 0, shake = 0;
const pw = k => run.powers[k]||0;

function showScreen(id){
  for(const s of ['scrTitle','scrMusic','scrPick','scrPause','scrOver','scrOptions']) $(s).hidden = s!==id;
  const inGame = id===null;
  $('hud').hidden = !(inGame || id==='scrPause' || id==='scrPick');
  if(!inGame) $('balance').hidden = true;
  $('progress').hidden = $('hud').hidden;
  $('touch').hidden = !(inGame && isTouch && !padActive);
  menuFocus = 0; menuEl = null;
  focusMenu();
}
const isFree = () => run.mode === 'free' || run.mode === 'skate';
/* Tricky mode: six clean tricks fill the meter; LT spends it for 10 s of extra speed and faster rotation */
const TRICKY_NEED = 6, TRICKY_TIME = 10;
const Tricky = { meter:0, left:0, enabled: store('pp_tricky') !== 'off',
  get on(){ return this.left > 0; },
  speed(){ return this.on ? 1.35 : 1; }, spin(){ return this.on ? 1.55 : 1; },
  add(){
    if(!this.enabled || this.on || this.meter >= TRICKY_NEED) return;
    this.meter++;
    if(this.meter === TRICKY_NEED) setTimeout(() => { if(state === 'ride' && !this.on && this.meter >= TRICKY_NEED) popup('Tricky ready', padActive ? 'PRESS LT' : isTouch ? 'TAP THE METER' : 'PRESS T'); }, 1100);
  },
  start(){
    if(!this.enabled || this.on || this.meter < TRICKY_NEED || state !== 'ride') return;
    this.left = TRICKY_TIME; this.meter = 0;
    popup('Tricky mode', '10 SECONDS'); P.squashV += 2;
  },
  tick(dt){ if(this.left > 0){ this.left = Math.max(0, this.left - dt); if(!this.left) popup('', 'TRICKY MODE OVER'); } },
  reset(full){ this.left = 0; if(full) this.meter = 0; }
};
function renderTricky(){
  const el = $('tricky');
  el.hidden = !Tricky.enabled;
  if(!Tricky.enabled) return;
  const fill = Tricky.on ? Tricky.left/TRICKY_TIME : Tricky.meter/TRICKY_NEED;
  el.style.setProperty('--fill', (fill*100).toFixed(1) + '%');
  const ready = !Tricky.on && Tricky.meter >= TRICKY_NEED;
  el.classList.toggle('ready', ready); el.classList.toggle('on', Tricky.on);
  $('trickyLbl').textContent = Tricky.on ? `TRICKY ${Math.ceil(Tricky.left)}` : ready ? (padActive ? 'TRICKY · LT' : isTouch ? 'TRICKY · TAP' : 'TRICKY · T') : 'TRICKY';
}
$('tricky').addEventListener('click', () => Tricky.start());
function setTrickyOption(on){
  Tricky.enabled = on; store('pp_tricky', on ? 'on' : 'off');
  if(!on) Tricky.reset(true);
  $('optTricky').textContent = on ? 'ON' : 'OFF'; $('optTricky').setAttribute('aria-pressed', String(on));
  renderTricky();
}
const Opts = { trees: store('pp_trees') !== 'off' };
// the course keeps every tree it generated; the option only decides which ones are used
function applyTreeOption(c){ if(!c.allTrees) c.allTrees = c.trees; c.trees = Opts.trees ? c.allTrees : []; }
function setTreesOption(on){
  const changed = on !== Opts.trees;
  Opts.trees = on; store('pp_trees', on ? 'on' : 'off');
  $('optTrees').textContent = on ? 'ON' : 'OFF'; $('optTrees').setAttribute('aria-pressed', String(on));
  if(changed && course) showCourse();
}
let optionsReturn = 'scrTitle';
function openOptions(from){ optionsReturn = from; labelGfx(); setTrickyOption(Tricky.enabled); setTreesOption(Opts.trees); showScreen('scrOptions'); }
const isSkate = () => run.mode === 'skate';
/* Snowskate flip tricks: the board turns under your feet while you stay upright */
const FLIP_TRICKS = {
  'Kickflip':     { rx: -TAU, ry: 0,    dur: 0.36, pts: 320 },
  'Heelflip':     { rx:  TAU, ry: 0,    dur: 0.36, pts: 320 },
  'Pop Shove-it': { rx: 0,    ry: Math.PI, dur: 0.3, pts: 260 },
  'Tre Flip':     { rx: -TAU, ry: TAU,  dur: 0.5,  pts: 620 }
};
const FLIP_BUTTONS = { x:'Kickflip', b:'Heelflip', lb:'Pop Shove-it', rb:'Tre Flip' };
function startRun(){ run = { mode:'run', peak:1, score:0, hearts:3, maxHearts:3, powers:{}, combo:0 }; Tricky.reset(true); startPeak(); }
function startFree(){ run = { mode:'free', peak:1, score:0, hearts:3, maxHearts:3, powers:{}, combo:0 }; Tricky.reset(true); startPeak(); }
function startSkate(){ run = { mode:'skate', peak:1, score:0, hearts:3, maxHearts:3, powers:{}, combo:0 }; Tricky.reset(true); startPeak(); }
function startPeak(){
  Tricky.reset(false);
  genCourse(run.peak, (Math.random()*1e9)|0, isFree(), isSkate());
  if(isFree()){ course.flakes = []; course.flakeZ = new Float32Array(0); }   // no gems in Free Ride or Snowskate
  setMood(isSkate() ? 'street' : 'mountain'); rider.setOutfit(isSkate());
  P.grind = null; P.manual = null; P.bt = null; P.btDone.length = 0; P.press = null; P.pushT = 0; P.bal = 0; P.camSide = 0; P.lastRail = null;
  showCourse();
  P.x=0; P.z=12; P.y=groundH(0,12); P.vy=0; P.heading=0; P.speed=10; P.grounded=true; P.airT=0;
  P.spin=0; P.flip=0; P.crashT=0; P.invuln=1; P.crashed=false; P.shield=pw('shield'); P.groundT=0; P.bigAir=false; P.grab=null; P.grabT=0; P.grabName=null;
  rider.flipG.rotation.set(0,0,0); timeScale = 1; P.squash = 0; P.squashV = 0; P.spinVel = 0; P.flipVel = 0;
  FX.reset();
  state='ride'; camYaw=0; placeCamera(1, true); rider.resetScarf();
  showScreen(null);
  $('peakLbl').textContent = isSkate() ? `SNOWSKATE · SPOT ${run.peak}` : isFree() ? `FREE RIDE · MTN ${run.peak}` : `PEAK ${run.peak}`;
  $('hearts').hidden = isFree();
  renderHearts();
  const feat = `${course.kickers.filter(k=>k.mega).length} MEGA RAMPS · ${course.cliffs.length} CLIFFS`;
  if(isSkate()) popup(run.peak===1 ? 'Snowskate' : 'New Spot', `${course.rails.length} RAILS & LEDGES · ${course.stairs.length} STAIR SETS`);
  else if(isFree()) popup(run.peak===1 ? 'Free Ride' : 'New Mountain', feat);
  else popup(`Peak ${run.peak}`, run.peak===1 ? 'DROP IN' : feat);
}
function takeoff(){
  if(P.press) endPress();
  if(P.manual) endManual(true);
  P.grounded = false; P.airT = 0; P.spinStart = P.spin; P.jumpsLeft = pw('double'); P.grabT = 0; P.grabName = null;
  // launching off a mega ramp or a big cliff earns slow motion
  P.bigAir = false;
  for(const k of course.kickers) if(k.mega && Math.abs(P.x-k.x) < k.w+1 && P.z > k.z+k.len*0.6 && P.z < k.z+k.len+2) P.bigAir = true;
  for(const cl of course.cliffs) if(cl.d > 9 && P.z > cl.z-6 && P.z < cl.z+2) P.bigAir = true;
}
function renderHearts(){ $('hearts').innerHTML = Array.from({length:run.maxHearts}, (_,i)=>`<i class="heart${i<run.hearts?'':' off'}"></i>`).join(''); }

let popTimer = 0;
function popup(t, s='', bad=false){ $('popT').textContent=t; $('popS').textContent=s; $('popup').classList.toggle('bad', bad); $('popup').classList.add('show'); popTimer = 1.4; }

function crash(reason){
  if(P.invuln>0 || state!=='ride') return;
  if(reason==='tree' && P.shield>0){ P.shield--; P.invuln=1.2; P.speed*=0.6; popup('Saved!','TREE HUGGER'); return; }
  state='crash'; P.speed*=0.35; run.combo=0; P.grab=null; timeScale = 1; P.grind = null; P.manual = null; P.bt = null; P.btDone.length = 0; P.press = null; P.bal = 0;
  P.crashT = isFree() ? 1.1 : 1.6;
  if(!isFree()){ run.hearts--; renderHearts(); }
  P.tumble.set((Math.random()-.5)*14, (Math.random()-.5)*10, (Math.random()-.5)*14);
  Music.crash(); shake = reduceMotion ? 0 : 0.6;
  FX.landing(P, Math.max(14, -P.vy + P.speed*0.4)); FX.pop(P, 4, 0.9);
  const sub = isFree() ? 'SHAKE IT OFF' : (run.hearts>0 ? `${run.hearts} ${run.hearts===1?'HEART':'HEARTS'} LEFT` : 'RUN OVER');
  popup(reason==='tree' ? 'Timber!' : reason==='bail' ? 'Bail' : reason==='block' ? 'Came up short' : 'Wipeout', sub, true);
}
const GRAB_NAMES = { indy:'Indy', method:'Method', tail:'Tail Grab', nose:'Nose Grab' };
function scoreTrick(names, pts, opts={}){
  if(opts.sketchy){
    pts = Math.round(pts*0.4/10)*10; run.score += pts; run.combo = 0; P.speed *= 0.7;
    P.squashV -= 3; pose.hv -= 2; P.lean = (Math.random()<.5?-1:1)*0.5;
    popup('Sketchy!', names.length ? `${names.join(' + ')} · +${pts.toLocaleString()}` : 'SAVED IT', true);
    Music.land(true); if(!reduceMotion) shake = Math.max(shake, 0.4);
    return;
  }
  run.combo++;
  let mult = (1 + (run.combo-1)*0.5) * (opts.style ? 1.25 : 1);
  if(pw('bass') && run.combo>=3) mult *= 1.25;
  pts = Math.round(pts*mult/10)*10;
  run.score += pts;
  popup(names.join(' + '), `+${pts.toLocaleString()}${mult>1?`  ×${mult.toFixed(1)}`:''}${opts.style ? '  STYLE' : ''}`);
  Music.land(true); if(!reduceMotion && !opts.quiet) shake = Math.max(shake, 0.25);
  Tricky.add();                     // after the trick's own popup, so "Tricky ready" isn't hidden by it
}
function land(){
  const air = P.airT, gT = P.grabT, gName = P.grabName;
  const bt = P.bt, flipsDone = P.btDone.slice();
  P.grounded = true; P.airT = 0; P.jumpsLeft = 0; P.grab = null; P.grabT = 0; P.grabName = null; P.bigAir = false; P.spinVel = 0; P.flipVel = 0;
  P.bt = null; P.btDone.length = 0; P.grabT = 0;
  // snowskate: the board has to be back under your feet
  if(bt && bt.prog < 0.7){ crash('bail'); return; }
  if(air < 0.35 && !flipsDone.length && !bt){ P.spin = Math.round(P.spin/Math.PI)*Math.PI; P.flip = 0; return; }
  const spinR = Math.round(P.spin/Math.PI)*Math.PI, spinErr = Math.abs(P.spin-spinR);
  const flipR = Math.round(P.flip/TAU)*TAU, flipErr = Math.abs(P.flip-flipR);
  const tol = 0.95 + pw('soft')*0.3;            // about 55 degrees off still lands clean
  let sketchy = !!bt;                           // caught the board late
  if(spinErr > tol || flipErr > tol*1.1){
    if(spinErr > tol + 0.6 || flipErr > tol*1.1 + 0.6){ crash('land'); return; }
    sketchy = true;                              // way off but saveable: keep riding, lose the combo
  }
  const deg = Math.round(Math.abs(spinR-P.spinStart)*180/Math.PI);
  const flips = Math.round(Math.abs(flipR)/TAU), front = flipR>0;
  P.spin = spinR; P.flip = 0;
  let pts = air*120 + (deg/180)*260 + flips*750;
  const names = [];
  if(air > 2.2){ names.push('Mega Air'); pts += air*150; }
  if(flips) names.push((flips>1?['','','Double ','Triple '][Math.min(flips,3)]:'') + (front?'Frontflip':'Backflip'));
  const grabbed = gT > 0.25;
  const grabName = grabbed ? (gT > 0.9 ? 'Tweaked ' : '') + GRAB_NAMES[gName] : '';
  const flipName = flipsDone.join(' ');
  for(const f of flipsDone) pts += FLIP_TRICKS[f] ? FLIP_TRICKS[f].pts : 300;
  if(grabbed) pts += gT*350;
  // spins carry the grab or flip trick in one name, the way riders call them: "540 Indy", "180 Kickflip"
  const spinPart = deg >= 180 ? String(deg) : '';
  const main = [spinPart, flipName || grabName].filter(Boolean).join(' ');
  if(main) names.push(main);
  if(flipName && grabName) names.push(grabName);
  if(!names.length && air>1.1) names.push('Big Air');
  if(sketchy) scoreTrick(names, pts, { sketchy:true });
  else if(names.length) scoreTrick(names, pts, { style: deg >= 180 && grabbed });
  else { run.score += Math.round(air*60); Music.land(true); }
  P.groundT = 0;
}
/* Snowboard presses: hold LB/RB on the snow; steering while pressed butters the board around */
function endPress(){
  const t = P.pressT, type = P.press;
  P.press = null; P.spinVel = 0;
  const target = Math.round(P.spin/Math.PI)*Math.PI;
  const deg = Math.round(Math.abs(target - P.pressSpin0)*180/Math.PI);
  P.spinTarget = target;
  if(t < 0.5 && deg < 180) return;
  const name = (type === 'nose' ? 'Nose' : 'Tail') + (deg >= 180 ? ` Butter ${deg}` : ' Press');
  scoreTrick([name], t*120 + deg/180*220, { quiet:true });
}
function finishPeak(){
  if(isFree()){ run.peak++; startPeak(); return; }
  run.score += 1000*run.peak;
  if(run.hearts < run.maxHearts) run.hearts++;
  state='pick';
  const keys = Object.keys(POWERS).sort(()=>Math.random()-.5).slice(0,3);
  $('pickTitle').textContent = `Peak ${run.peak} cleared`;
  $('pickSub').textContent = `+${(1000*run.peak).toLocaleString()} bonus and a heart back. Choose one upgrade for the next mountain.`;
  $('cards').innerHTML = keys.map((k,i)=>`<button class="card" data-p="${k}" id="pick${i}">${powerSvg(k)}<span class="nm">${POWERS[k].name}</span><span class="ds">${POWERS[k].desc}</span><span class="lv">${pw(k)?`OWNED ×${pw(k)} · STACKS`:'NEW'}</span></button>`).join('');
  $('cards').querySelectorAll('.card').forEach(b => b.addEventListener('click', () => choosePower(b.dataset.p)));
  showScreen('scrPick');
}
function choosePower(k){
  run.powers[k] = pw(k)+1;
  if(k==='heart'){ run.maxHearts++; run.hearts = run.maxHearts; }
  run.peak++; startPeak();
}
function gameOver(){
  state='over';
  const cleared = run.peak-1;
  if(run.score > best){ best = run.score; store('pp_best', best); }
  if(cleared > bestPeak){ bestPeak = cleared; store('pp_bestPeak', bestPeak); }
  $('ovScore').textContent = run.score.toLocaleString(); $('ovPeaks').textContent = cleared; $('ovBest').textContent = best.toLocaleString();
  const owned = Object.entries(run.powers).map(([k,n])=>`${POWERS[k].name}${n>1?` ×${n}`:''}`);
  $('ovPowers').textContent = owned.length ? `Build: ${owned.join(', ')}` : 'No upgrades this run. Clear a peak to pick one.';
  updateBest(); showScreen('scrOver');
}
function updateBest(){ $('bestLbl').textContent = best.toLocaleString(); $('bestPeakLbl').textContent = bestPeak; }
updateBest();

/* ---------- Input ---------- */
const keys = new Set();
let isTouch = 'ontouchstart' in window, padActive = false;
const touchKeys = new Set();
addEventListener('keydown', e => {
  if(e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault();
  if(e.code==='Escape' || e.code==='KeyP') togglePause();
  if(e.code==='KeyN') Music.next();
  if(e.code==='KeyT' && state==='ride') Tricky.start();
  if(state==='pick' && /^Digit[123]$/.test(e.code)){ const b=$('pick'+(+e.code.slice(-1)-1)); if(b) b.click(); }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); if(state==='ride') togglePause(); });
document.querySelectorAll('.tb').forEach(b => {
  const k = b.dataset.k;
  const on = e => { e.preventDefault(); touchKeys.add(k); b.classList.add('on'); };
  const off = e => { e.preventDefault(); touchKeys.delete(k); b.classList.remove('on'); };
  b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
});
let prevPad = {};
const input = { steer:0, vert:0, tuck:false, jump:false, jumpEdge:false, grab:null };
function readInput(){
  let steer = 0, vert = 0, tuck = false, jump = false;
  if(keys.has('ArrowLeft')||keys.has('KeyA')||touchKeys.has('left')) steer -= 1;
  if(keys.has('ArrowRight')||keys.has('KeyD')||touchKeys.has('right')) steer += 1;
  if(keys.has('ArrowUp')||keys.has('KeyW')) vert -= 1;
  if(keys.has('ArrowDown')||keys.has('KeyS')||touchKeys.has('down')) vert += 1;
  if(keys.has('ShiftLeft')||keys.has('ShiftRight')) tuck = true;
  if(keys.has('Space')||touchKeys.has('jump')) jump = true;
  const tb = { x: keys.has('KeyJ')||touchKeys.has('grab'), b: keys.has('KeyK'), lb: keys.has('KeyQ'), rb: keys.has('KeyE') };
  const np = nativeGamepad();
  const pads = np ? [np] : (navigator.getGamepads ? navigator.getGamepads() : []);
  const now = {};
  for(const gp of pads){
    if(!gp) continue;
    const ax = Math.abs(gp.axes[0])>0.2 ? gp.axes[0] : 0, ay = Math.abs(gp.axes[1])>0.25 ? gp.axes[1] : 0;
    const btn = i => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value>0.4);
    steer += ax; vert += ay;
    if(btn(14)) steer -= 1; if(btn(15)) steer += 1; if(btn(12)) vert -= 1; if(btn(13)) vert += 1;
    if(btn(7)) tuck = true;
    if(btn(0)) jump = true;
    if(btn(2)) tb.x = true; if(btn(1)) tb.b = true; if(btn(4)) tb.lb = true; if(btn(5)) tb.rb = true;
    for(const i of [0,1,2,3,4,5,6,7,9,12,13,14,15]) now[i] = now[i] || btn(i);
    if(Object.values(now).some(Boolean) || ax || ay){ if(!padActive){ padActive = true; $('touch').hidden = true; } }
    break;
  }
  const edge = i => now[i] && !prevPad[i];
  if(edge(9)) togglePause();
  const inMenu = ['scrTitle','scrMusic','scrPick','scrPause','scrOver','scrOptions'].some(s => !$(s).hidden);
  if(!inMenu && state==='ride'){ if(edge(3)) Music.next(); if(edge(6)) Tricky.start(); }
  if(inMenu){
    // the stick/d-pad moves to the nearest button in that direction; holding repeats and speeds up
    let dir = null;
    if(now[12]) dir = 'up'; else if(now[13]) dir = 'down'; else if(now[14]) dir = 'left'; else if(now[15]) dir = 'right';
    else if(Math.abs(vert) > 0.6 && Math.abs(vert) >= Math.abs(steer)) dir = vert < 0 ? 'up' : 'down';
    else if(Math.abs(steer) > 0.6) dir = steer < 0 ? 'left' : 'right';
    const t = performance.now();
    if(dir && dir !== menuHeldDir){ navMove(dir); menuHeldDir = dir; menuHoldStart = t; menuRepeatAt = t + 300; }
    else if(dir && t >= menuRepeatAt){ navMove(dir); const held = t - menuHoldStart; menuRepeatAt = t + (held > 1500 ? 30 : held > 800 ? 55 : 90); }
    else if(!dir) menuHeldDir = null;
    const cur = focusables()[menuFocus];
    const onMusic = !$('scrMusic').hidden;
    if(edge(0) && cur){ if(cur.tagName === 'INPUT') cur.focus(); else cur.click(); }
    if(edge(2) && cur && cur.classList.contains('lrow') && cur.dataset.r) libActivate(cur, true);
    if(onMusic){
      if(edge(4)) libTabStep(-1);
      if(edge(5)) libTabStep(1);
      if(edge(6)) libPage(-1);
      if(edge(7)) libPage(1);
    } else {
      if(edge(3) && state==='pause') Music.next();
      if(edge(4) && state==='pause') Music.prev();
    }
    if(edge(1)){
      if(!$('scrMusic').hidden){ if(!libBack()) $('btnMusicBack').click(); }
      else if(!$('scrPause').hidden) $('btnResume').click();
      else if(!$('scrOptions').hidden) $('btnOptionsBack').click();
    }
  }
  prevPad = now;
  input.jumpEdge = jump && !input.jump;
  input.steer = clamp(steer,-1,1); input.turn = -input.steer; input.vert = clamp(vert,-1,1);
  input.tuck = tuck || (P.grounded && input.vert>0.5 && !isSkate()); input.jump = jump;
  const prevTb = input.tb || {};
  input.trickEdge = ['x','b','lb','rb'].find(k => tb[k] && !prevTb[k]) || null;
  input.tb = tb;
  input.grab = tb.x ? 'indy' : tb.b ? 'method' : tb.lb ? 'tail' : tb.rb ? 'nose' : null;
  input.press = tb.lb ? 'tail' : tb.rb ? 'nose' : null;
}
let menuFocus = 0, menuHeldDir = null, menuRepeatAt = 0, menuHoldStart = 0, menuEl = null;
function focusables(){
  const scr = ['scrTitle','scrMusic','scrPick','scrPause','scrOver','scrOptions'].map($).find(s=>!s.hidden);
  return scr ? [...scr.querySelectorAll('button, input[type=text]')].filter(b => b.offsetParent!==null && b.tabIndex !== -1 && !b.disabled) : [];
}
const isRow = el => el && el.classList.contains('lrow') && el.dataset.r !== undefined;
function setFocus(el){
  const f = focusables(); const i = f.indexOf(el);
  if(i < 0) return;
  menuFocus = i; menuEl = el; focusMenu();
}
/* Directional focus: inside the song list up/down go row by row; everywhere else the nearest button
   in the pushed direction wins (same row first for left/right, same column first for up/down). */
function navMove(dir){
  const f = focusables(); if(!f.length) return;
  const cur = f[menuFocus];
  if(!cur){ setFocus(f[0]); return; }
  if(isRow(cur) && (dir === 'up' || dir === 'down')){
    const rows = f.filter(isRow), i = rows.indexOf(cur), j = i + (dir === 'down' ? 1 : -1);
    if(j >= 0 && j < rows.length){ setFocus(rows[j]); return; }
  }
  const list = $('libList'), lr = list.getBoundingClientRect();
  const r = cur.getBoundingClientRect(), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
  let best = null, bestScore = Infinity;
  for(const el of f){
    if(el === cur) continue;
    const b = el.getBoundingClientRect();
    if(isRow(el)){
      if(isRow(cur)) continue;                                   // left/right never wander inside the list
      if(b.bottom < lr.top || b.top > lr.bottom) continue;       // only rows you can see
    }
    const bx = (b.left + b.right) / 2, by = (b.top + b.bottom) / 2;
    const gapX = Math.max(0, b.left - r.right, r.left - b.right), gapY = Math.max(0, b.top - r.bottom, r.top - b.bottom);
    let along, across;
    if(dir === 'down'){ if(by <= cy + 2) continue; along = by - cy; across = gapX; }
    else if(dir === 'up'){ if(by >= cy - 2) continue; along = cy - by; across = gapX; }
    else if(dir === 'right'){ if(bx <= cx + 2 || b.left < r.left) continue; along = bx - cx; across = gapY; }
    else { if(bx >= cx - 2 || b.right > r.right) continue; along = cx - bx; across = gapY; }
    const score = along + across * (dir === 'left' || dir === 'right' ? 12 : 3);
    if(score < bestScore){ bestScore = score; best = el; }
  }
  if(best){
    // coming into the list from above lands on the top visible row, from below on the bottom one
    if(isRow(best) && !isRow(cur)){
      const vis = f.filter(isRow).filter(el => { const b = el.getBoundingClientRect(); return b.bottom > lr.top + 2 && b.top < lr.bottom - 2; });
      if(vis.length) best = dir === 'up' ? vis[vis.length - 1] : vis[0];
    }
    setFocus(best);
  }
}
function moveFocus(d){ navMove(d < 0 ? 'up' : 'down'); }
/* Music screen shortcuts: LB/RB switch tabs, LT/RT jump a page of songs */
function libTabStep(d){
  const tabs = [...document.querySelectorAll('#libTabs button')];
  const i = tabs.findIndex(b => b.dataset.tab === Lib.tab);
  const next = tabs[(i + d + tabs.length) % tabs.length];
  const wasInList = isRow(focusables()[menuFocus]);
  next.click();
  const rows = focusables().filter(isRow);
  setFocus(wasInList && rows.length ? rows[0] : next);
  $('libList').scrollTop = 0;
}
function libPage(d){
  const f = focusables(), rows = f.filter(isRow); if(!rows.length) return;
  const cur = f[menuFocus], i = Math.max(0, rows.indexOf(cur));
  const per = Math.max(3, Math.floor($('libList').clientHeight / (rows[0].offsetHeight + 2)) - 1);
  setFocus(rows[clamp((isRow(cur) ? i : 0) + d * per, 0, rows.length - 1)]);
}
function focusMenu(keep){
  const f = focusables(); if(!f.length) return;
  // after the list redraws, stay on the same row number (or the nearest one left)
  if(menuEl && !menuEl.isConnected && keep && isRow(menuEl)){
    const rows = f.filter(isRow), want = +menuEl.dataset.r;
    const row = rows.find(el => +el.dataset.r === want) || rows[Math.min(want, rows.length - 1)];
    if(row) menuFocus = f.indexOf(row);
  } else if(menuEl && menuEl.isConnected && f.includes(menuEl)) menuFocus = f.indexOf(menuEl);
  menuFocus = clamp(menuFocus, 0, f.length-1);
  f.forEach((b,i)=>b.classList.toggle('focus', padActive && i===menuFocus));
  const el = f[menuFocus];
  menuEl = el;
  if(padActive && el){
    if(el.tagName !== 'INPUT' || !keep) el.focus({preventScroll:true});
    el.scrollIntoView({ block:'nearest' });
  }
}
function togglePause(){
  if(state==='ride'){
    state='pause';
    $('pauseInfo').textContent = isFree() ? `Free Ride · mountain ${run.peak} · ${run.score.toLocaleString()} points this session` : `Peak ${run.peak} · ${run.score.toLocaleString()} points · ${Music.tracks.length} songs in rotation`;
    $('btnNewMtn').hidden = !isFree(); $('btnNewMtn').textContent = isSkate() ? 'NEW SPOT' : 'NEW MOUNTAIN'; $('btnQuit').textContent = isFree() ? 'END SESSION' : 'QUIT RUN';
    showScreen('scrPause');
  }
  else if(state==='pause'){ state='ride'; showScreen(null); }
}
async function begin(btn, fn){
  btn.disabled = true;
  try{
    await Promise.race([Music.ensure(), new Promise(r => setTimeout(r, 3000))]);
    Music.play();
  } catch(e){ reportError('Music couldn\u2019t start: ' + (e && e.message || e)); }
  btn.disabled = false;
  fn();
}
$('btnStart').addEventListener('click', () => begin($('btnStart'), startRun));
$('btnFree').addEventListener('click', () => begin($('btnFree'), startFree));
$('btnSkate').addEventListener('click', () => begin($('btnSkate'), startSkate));
$('btnNewMtn').addEventListener('click', () => { run.peak++; startPeak(); });
let musicReturn = 'scrTitle';
function openMusic(from){
  musicReturn = from; showScreen('scrMusic'); renderLib();
  $('libList').scrollTop = 0;
  const rows = focusables().filter(isRow); if(rows.length) setFocus(rows[0]);   // start on your songs
}
$('btnMusic').addEventListener('click', () => openMusic('scrTitle'));
$('btnPauseMusic').addEventListener('click', () => openMusic('scrPause'));
$('btnMusicBack').addEventListener('click', () => { Lib.drill = null; showScreen(musicReturn); });
$('btnResume').addEventListener('click', togglePause);
$('btnOptions').addEventListener('click', () => openOptions('scrTitle'));
$('btnPauseOptions').addEventListener('click', () => openOptions('scrPause'));
$('optTricky').addEventListener('click', () => setTrickyOption(!Tricky.enabled));
$('optTrees').addEventListener('click', () => setTreesOption(!Opts.trees));
$('btnOptionsBack').addEventListener('click', () => showScreen(optionsReturn));
$('btnSkip').addEventListener('click', () => Music.next());
$('btnQuit').addEventListener('click', () => { if(isFree()) $('btnTitle').click(); else gameOver(); });
$('btnAgain').addEventListener('click', () => { Music.play(); startRun(); });
$('btnTitle').addEventListener('click', () => { toTitle(); showScreen('scrTitle'); });
$('optGfx').addEventListener('click', () => { const o = ['auto','high','light']; setGfx(o[(o.indexOf(Gfx.want)+1)%3]); });

/* ---------- Simulation ---------- */
function step(dt){
  const c = course;
  if(state==='crash'){
    P.crashT -= dt;
    P.speed *= Math.exp(-dt*1.5);
    const fx = Math.sin(P.heading), fz = Math.cos(P.heading);
    P.x += fx*P.speed*dt; P.z += fz*P.speed*dt;
    P.y = Math.max(groundH(P.x,P.z), P.y + P.vy*dt); P.vy -= G*dt;
    rider.flipG.rotation.x += P.tumble.x*dt; rider.flipG.rotation.z += P.tumble.z*dt; rider.spinG.rotation.y += P.tumble.y*dt;
    if(P.crashT <= 0){
      if(run.hearts <= 0){ gameOver(); return; }
      state='ride'; P.invuln=1.6; P.crashed=true; P.spin=0; P.flip=0; P.heading=0; P.speed=Math.max(P.speed,8); P.grounded=true; P.y=groundH(P.x,P.z); P.vy=0;
      rider.flipG.rotation.set(0,0,0);
    }
    return;
  }
  if(state!=='ride') return;
  Tricky.tick(dt);
  P.invuln = Math.max(0, P.invuln-dt);
  const skate = isSkate();
  if(skate){
    P.railCool = Math.max(0, P.railCool - dt);
    if(P.grind){ stepGrind(dt); collectFlakes(c, dt); if(P.z >= c.L) finishPeak(); return; }
  }
  const g = P.grounded ? G : G*Math.max(0.6, 1 - 0.2*pw('moon'));
  if(P.grounded){
    P.groundT += dt;
    if(P.groundT > 3 && run.combo){ run.combo = 0; }
    // presses and butters (snowboard): steering spins the board on the snow instead of carving
    const pressing = !isSkate() && input.press && P.speed > 4;
    if(pressing){
      if(!P.press){ P.press = input.press; P.pressT = 0; P.pressSpin0 = Math.round(P.spin/Math.PI)*Math.PI; P.spinTarget = null; }
      P.pressT += dt;
      P.spinVel += (input.turn*3.6 - P.spinVel)*(1-Math.exp(-dt*6));
      P.spin += P.spinVel*dt;
    } else if(P.press) endPress();
    if(P.spinTarget !== null){ P.spin = lerp(P.spin, P.spinTarget, 1-Math.exp(-dt*10)); if(Math.abs(P.spin-P.spinTarget) < 0.01){ P.spin = P.spinTarget; P.spinTarget = null; } }
    const turnRate = (isSkate() ? 2.6 : 1.9 - Math.min(P.speed/40,1)*0.6) * (pressing ? 0.3 : 1);
    P.heading = clamp(P.heading + input.turn*turnRate*dt, -1.35, 1.35);
    if(!input.turn) P.heading *= Math.exp(-dt*0.4);
    const fx = Math.sin(P.heading), fz = Math.cos(P.heading);
    const dh = groundH(P.x+fx*0.6, P.z+fz*0.6) - groundH(P.x-fx*0.6, P.z-fz*0.6);
    const slope = dh/1.2;
    if(skate){
      // snowskate: push to keep rolling, gentle top speed, manuals on the tail or nose
      const maxV = 15*Tricky.speed();
      P.speed += -slope*G*dt;
      if(input.tuck && P.speed < 13*Tricky.speed() && !P.manual){ P.speed += 7*Tricky.speed()*dt; P.pushT += dt; } else P.pushT = 0;
      if(Tricky.on && P.speed < 13*Tricky.speed()) P.speed += 3.5*dt;
      P.speed -= (0.9 + Math.abs(input.turn)*P.speed*0.18 + (P.speed>maxV ? (P.speed-maxV)*1.5 : 0))*dt;
      P.speed = clamp(P.speed, 2, 24);
      const want = input.vert < -0.6 ? 'tail' : input.vert > 0.6 ? 'nose' : null;
      if(want && !P.manual && P.speed > 3){ P.manual = want; P.manualT = 0; P.bal = (Math.random()-.5)*0.15; P.balV = 0; }
      if(P.manual){
        if(!want){ endManual(true); }
        else {
          P.manualT += dt;
          P.balV += (P.bal*2.2 + (Math.random()-.5)*2.4)*dt - input.turn*3.5*dt; P.balV *= Math.exp(-2.5*dt); P.bal += P.balV*dt;
          if(Math.abs(P.bal) > 1) endManual(false);
        }
      }
    } else {
      const maxV = (input.tuck ? 38*(1+0.12*pw('turbo')) : 30)*Tricky.speed();
      P.speed += -slope*G*dt;
      if(Tricky.on && P.speed < maxV) P.speed += 5*dt;
      P.speed -= (0.6 + Math.abs(input.turn)*P.speed*0.22 + (P.speed>maxV ? (P.speed-maxV)*1.5 : 0) + 0.008*P.speed*P.speed*(input.tuck?0.55:1))*dt;
      P.speed = clamp(P.speed, 3, 60);
    }
    P.pitch = lerp(P.pitch, -Math.atan(slope), 1-Math.exp(-dt*12));
    { const tgt = -input.turn*0.42*clamp(P.speed/20,0.3,1); P.leanV += (tgt-P.lean)*90*dt; P.leanV *= Math.exp(-11*dt); P.lean += P.leanV*dt; }
    // ollie (A); on the snowskate a trick button pops and flips the board in one go
    const flipPop = skate && input.trickEdge;
    if(input.jumpEdge || flipPop){
      if(P.manual) endManual(true);
      P.vy = Math.max(P.vy,0) + (skate ? 6.7 : 8.2) + Math.max(0,P.vy*0.3); takeoff(); P.popped=true; pose.hv += 2.6; P.squashV += 3.2; FX.pop(P, 1, 0.4);
      if(flipPop) startFlip(FLIP_BUTTONS[input.trickEdge]);
    }
  } else {
    P.airT += dt;
    const spinRate = 7.4*(1+0.35*pw('whirl'))*Tricky.spin(), flipRate = 5.8*(1+0.25*pw('whirl'))*Tricky.spin();
    // spins and flips build up and carry momentum, so they whip around instead of snapping
    P.spinVel += (input.turn*spinRate - P.spinVel)*(1-Math.exp(-dt*(input.turn ? 7 : 3)));
    if(!skate) P.flipVel += (-input.vert*flipRate - P.flipVel)*(1-Math.exp(-dt*(input.vert ? 8 : 3.5)));
    if(skate){
      if(input.trickEdge && !P.bt) startFlip(FLIP_BUTTONS[input.trickEdge]);
      if(P.bt){ P.bt.prog += dt*Tricky.spin()/P.bt.dur; if(P.bt.prog >= 1){ P.btDone.push(P.bt.name); P.bt = null; } }
    }
    // landing assist: just before touchdown, ease into the nearest clean rotation
    const tl = timeToLand();
    if(tl < 0.4){
      const k = 1-Math.exp(-dt*14);
      if(Math.abs(input.turn) < 0.3) P.spinVel = lerp(P.spinVel, (Math.round(P.spin/Math.PI)*Math.PI - P.spin)*8, k);
      if(Math.abs(input.vert) < 0.3) P.flipVel = lerp(P.flipVel, (Math.round(P.flip/TAU)*TAU - P.flip)*8, k);
    }
    P.spin += P.spinVel*dt;
    P.flip += P.flipVel*dt;
    if(!skate && input.grab && P.airT > 0.1){ P.grab = input.grab; P.grabName = input.grab; P.grabT += dt; } else P.grab = null;
    P.pitch = lerp(P.pitch, 0, 1-Math.exp(-dt*3));
    P.lean = lerp(P.lean, 0, 1-Math.exp(-dt*4)); P.leanV = 0;
    if(input.jumpEdge){
      if(!P.popped && P.airT < 0.18){ P.vy += 6.5; P.popped = true; popup('', 'POP!'); }
      else if(P.jumpsLeft > 0){ P.vy = Math.max(P.vy,0) + 9; P.jumpsLeft--; for(let i=0;i<20;i++) FX.spray(P.x,P.y,P.z,(Math.random()-.5)*6,-Math.random()*3,(Math.random()-.5)*6); }
    }
    P.vy -= g*dt;
  }
  const fx = Math.sin(P.heading), fz = Math.cos(P.heading);
  P.x += fx*P.speed*dt; P.z += fz*P.speed*dt;
  P.x = skate ? clamp(P.x, -31, 31) : clamp(P.x, -W/2-25, W/2+25);   // the street ends at the sidewalks
  const gh = groundH(P.x, P.z);
  if(P.grounded){
    if(gh < P.y + (P.vy - G*dt)*dt - 0.03){ takeoff(); P.popped = false; P.y += P.vy*dt; if(P.vy > 4){ pose.hv += 1.6; P.squashV += 2.4; FX.pop(P, 2, 0.4); } }
    else { P.vy = clamp((gh - P.y)/dt, -60, 22); P.y = gh; }
  } else {
    P.y += P.vy*dt;
    if(skate && P.vy <= 3 && tryGrind()) return;
    if(P.y <= gh){
      const impact = -Math.min(0,P.vy), aired = P.airT;
      P.y = gh; P.vy = Math.min(0,P.vy); land();
      if(state === 'ride' && aired > 0.3){
        pose.hv -= clamp(impact*0.11, 0.4, 3.6);
        P.squashV -= clamp(impact*0.16, 1, 5.5);
        FX.landing(P, impact);
        if(!reduceMotion) shake = Math.max(shake, clamp((impact-10)/28, 0, 0.55));
      }
    }
  }
  if(P.invuln<=0){
    const trees = c.trees; let lo=0, hi=trees.length;
    while(lo<hi){ const m=(lo+hi)>>1; if(trees[m].z < P.z-2.5) lo=m+1; else hi=m; }
    for(let i=lo;i<trees.length && trees[i].z < P.z+2.5;i++){
      const t = trees[i], dx=t.x-P.x, dz=t.z-P.z, r=0.9*t.s+0.45;
      if(dx*dx+dz*dz < r*r && P.y < groundH(t.x,t.z)+7*t.s){ crash('tree'); break; }
    }
  }
  if(P.invuln<=0 && c.blocks){
    for(const b of c.blocks){
      if(Math.abs(b.z - P.z) > b.d/2 + 0.4 || Math.abs(b.x - P.x) > b.w/2 + 0.3) continue;
      if(P.y < (b.top ?? groundH(b.x,b.z) + b.h) - 0.05 && !P.grind){ crash('block'); break; }
    }
  }
  collectFlakes(c, dt);
  if(P.z >= c.L) finishPeak();
}
function collectFlakes(c, dt){
  const magR = 1.8 + pw('magnet')*6;
  const [flo, fhi] = c.flakes.length ? flakeWindow(P.z - magR - 25, P.z + magR + 25) : [0,0];
  for(let fi=flo; fi<fhi; fi++){
    const f = c.flakes[fi];
    if(f.got || Math.abs(f.z-P.z) > magR+2) continue;
    const dx=P.x-f.x, dy=(P.y+0.9)-f.y, dz=P.z-f.z, d=Math.hypot(dx,dy,dz);
    if(d < 1.7){ f.got = true; run.score += 25*(1+run.combo*0.5|0); Music.chime(); }
    else if(d < magR){ const k = Math.min(1, dt*10/d); f.x+=dx*k; f.y+=dy*k; f.z+=dz*k + P.speed*dt; }
  }
}

/* ---------- Snowskate: flips, grinds, manuals ---------- */
function startFlip(name){
  const t = FLIP_TRICKS[name]; if(!t || P.bt) return;
  P.bt = { name, prog:0, rx:t.rx, ry:t.ry, dur:t.dur };
}
function tryGrind(){
  const rails = course.rails;
  for(let i=0;i<rails.length;i++){
    const r = rails[i];
    if(r.z0 > P.z + 1) break;                                   // sorted by start
    if(P.z < r.z0 || P.z > r.z1 - 0.6) continue;
    if(r === P.lastRail && P.railCool > 0) continue;
    if(Math.abs(P.x - r.x) > r.w + 0.45) continue;
    const ry = railAt(r, P.z).y;
    if(P.y < ry - 0.35 || P.y > ry + 0.7) continue;
    // a flip that's still turning when you hit the rail means you're on the board's edge
    if(P.bt){ if(P.bt.prog < 0.7){ crash('bail'); return true; } P.btDone.push(P.bt.name); P.bt = null; }
    const slide = Math.abs(Math.sin(P.spin)) > 0.5;
    P.grind = { rail:r, slide, into: P.btDone.splice(0).join(' ') };
    P.grindT = 0; P.bal = (Math.random()-.5)*0.2; P.balV = 0;
    P.y = ry; P.vy = 0; P.grounded = false; P.spinVel = 0; P.flipVel = 0; P.airT = 0;
    pose.hv -= 1.2; P.squashV -= 1.4;
    for(let k=0;k<8;k++) FX.puff(P.x, P.y, P.z, FX.rnd(-1.5,1.5), FX.rnd(0.5,2), FX.rnd(-1,1), FX.rnd(0.15,0.3), FX.rnd(0.3,0.6), 0);
    return true;
  }
  return false;
}
function stepGrind(dt){
  const g = P.grind, r = g.rail, here = railAt(r, P.z);
  P.speed += -here.slope*G*dt*0.85 - (r.kind === 'rail' ? 0.5 : 1.0)*dt;
  P.speed = clamp(P.speed, 3, 22);
  P.z += P.speed*dt;
  P.x = lerp(P.x, r.x, 1-Math.exp(-dt*20));
  P.heading = lerp(P.heading, 0, 1-Math.exp(-dt*15));
  const target = g.slide ? Math.round((P.spin - Math.PI/2)/Math.PI)*Math.PI + Math.PI/2 : Math.round(P.spin/Math.PI)*Math.PI;
  P.spin = lerp(P.spin, target, 1-Math.exp(-dt*14));
  const ny = railAt(r, P.z).y; P.vy = (ny - P.y)/dt; P.y = ny;
  P.grindT += dt;
  // balance drifts; lean the stick against it
  P.balV += (P.bal*2.6 + (Math.random()-.5)*3.2)*dt - input.turn*4.2*dt; P.balV *= Math.exp(-2.5*dt); P.bal += P.balV*dt;
  if(Math.random() < dt*14) FX.puff(P.x, P.y + 0.05, P.z, FX.rnd(-1,1), FX.rnd(0.3,1.2), -P.speed*0.2, FX.rnd(0.12,0.25), FX.rnd(0.3,0.5), 0);
  if(Math.abs(P.bal) > 1){ P.grind = null; P.lastRail = r; P.railCool = 0.4; crash('bail'); return; }
  if(input.jumpEdge || input.trickEdge){                          // pop out, maybe with a flip
    endGrind(); P.vy = Math.max(P.vy, 0) + 5.6; P.popped = true; pose.hv += 2;
    if(input.trickEdge) startFlip(FLIP_BUTTONS[input.trickEdge]);
    return;
  }
  if(P.z >= r.z1) endGrind();
}
function endGrind(){
  const g = P.grind; P.grind = null; P.lastRail = g.rail; P.railCool = 0.4;
  const kind = g.slide ? (g.rail.kind === 'rail' ? 'Boardslide' : 'Noseslide') : (g.rail.kind === 'rail' ? '50-50' : '5-0 Grind');
  const name = (g.into ? g.into + ' to ' : '') + kind;
  scoreTrick([`${name} · ${P.grindT.toFixed(1)}s`], 150 + P.grindT*280 + (g.into ? 300 : 0), { quiet:true });
  takeoff();
  P.spinVel = (Math.round(P.spin/Math.PI)*Math.PI - P.spin)*4.5;    // turn back to straight on the way off
  P.bal = 0;
}
function endManual(ok){
  const t = P.manualT, type = P.manual; P.manual = null; P.bal = 0;
  if(!ok){ scoreTrick([], 0, { sketchy:true }); return; }
  if(t > 0.6) scoreTrick([`${type === 'nose' ? 'Nose Manual' : 'Manual'} · ${t.toFixed(1)}s`], t*180, { quiet:true });
}

function timeToLand(){
  const fx = Math.sin(P.heading)*P.speed, fz = Math.cos(P.heading)*P.speed, g = G*Math.max(0.6, 1 - 0.2*pw('moon'));
  for(let t=0.05; t<=0.4; t+=0.05){
    const y = P.y + P.vy*t - 0.5*g*t*t;
    if(y <= groundH(P.x + fx*t, P.z + fz*t)) return t;
  }
  return 1;
}

/* ---------- Camera + visuals ---------- */
const tgt = new THREE.Vector3();
function placeCamera(dt, snap){
  if(state==='title' || state==='over'){
    // a slow look around the rider while the menus are up
    orbitT += dt*(state==='over' ? 0.12 : 0.05); const wide = innerWidth > innerHeight*1.1, a = state==='over' ? orbitT : -0.62 + Math.sin(orbitT)*0.30, d = wide ? 5.0 : 6.4;
    tgt.set(P.x + Math.sin(a)*-d, P.y + (wide ? 1.15 : 1.5), P.z + Math.cos(a)*-d); tgt.y = Math.max(tgt.y, groundH(tgt.x, tgt.z) + 0.7); camera.position.copy(tgt);
    const side = wide ? 1.45 : 0; camera.lookAt(P.x - Math.cos(a)*side*-1, P.y + (wide ? 1.05 : 0.2), P.z + Math.sin(a)*side*-1*-1);
    camera.fov = wide ? 50 : 58; camera.updateProjectionMatrix(); backdrop.position.set(camera.position.x, camera.position.y, camera.position.z); return;
  }
  const yawT = P.heading;
  camYaw = snap ? yawT : lerp(camYaw, yawT, 1-Math.exp(-dt*3.2));
  const air = !P.grounded && state==='ride' && !P.grind;
  const skate = isSkate();
  // always right behind the rider; on the snowskate it rides lower and closer
  const back = skate ? 4.4 + P.speed*0.05 : 6.3 + P.speed*0.06 + (air && P.bigAir ? Math.min(P.airT*4, 5) : 0);
  const up = skate ? 1.7 + (air ? Math.min(P.airT*1.2, 1.4) : 0) : 2.75 + (air ? Math.min(P.airT*1.5, P.bigAir ? 4.5 : 2.5) : 0);
  P.camSide = 0;
  const tx = P.x - Math.sin(camYaw)*back + Math.cos(camYaw)*P.camSide, tz = P.z - Math.cos(camYaw)*back - Math.sin(camYaw)*P.camSide;
  const ty = Math.max(P.y + up, groundH(tx,tz) + 2);
  const k = snap ? 1 : 1-Math.exp(-dt*6);
  camera.position.x = lerp(camera.position.x, tx, k);
  camera.position.y = lerp(camera.position.y, ty, snap ? 1 : 1-Math.exp(-dt*(air ? 7 : 4)));
  camera.position.z = lerp(camera.position.z, tz, k);
  if(shake>0 && !reduceMotion){ camera.position.x += (Math.random()-.5)*shake; camera.position.y += (Math.random()-.5)*shake; shake = Math.max(0, shake-dt*1.5); }
  const ahead = air && P.bigAir ? 2 : skate ? 3 : 6;
  camera.lookAt(P.x + Math.sin(P.heading)*ahead, P.y + (skate ? 0.9 : 1.2), P.z + Math.cos(P.heading)*ahead);
  const fovT = skate ? 78 + clamp(P.speed/16,0,1)*10 : 64 + clamp(P.speed/38,0,1)*16;
  camera.fov = lerp(camera.fov, fovT, 1-Math.exp(-dt*3)); camera.updateProjectionMatrix();
  backdrop.position.set(P.x, P.y, P.z);
}
function updateRider(dt){
  rider.root.visible = state!=='over';
  rider.root.position.set(P.x, P.y, P.z);
  rider.root.rotation.set(P.pitch, P.heading, P.lean);
  if(state!=='crash'){ rider.spinG.rotation.y = P.spin; rider.flipG.rotation.set(P.flip, 0, 0); }
  animateRider(dt);
  // a little squash and stretch: long on takeoff, low on landing, then it springs back
  P.squashV += (-P.squash)*140*dt; P.squashV *= Math.exp(-10*dt); P.squash = clamp(P.squash + P.squashV*dt, -0.22, 0.18);
  rider.flipG.scale.set(1 - P.squash*0.4, 1 + P.squash*0.8, 1 - P.squash*0.4);
  rider.root.updateMatrixWorld(true);
  const tricking = state==='ride' && ((!P.grounded && P.airT > 0.12 && (Math.abs(P.spinVel) > 2 || Math.abs(P.flipVel) > 2 || P.grab || P.airT > 0.8)) || (Tricky.on && !P.grounded));
  rider.tips.forEach((tip, i) => { tip.getWorldPosition(tmpV); FX.streaks[i].push(tmpV, tricking); });
  rider.flipG.visible = !(P.invuln>0 && state==='ride' && ((performance.now()/90)|0)%2 && P.invuln < 1.55 && run.score >= 0 && P.crashed);
  rider.moveScarf(dt, P, rider.root.visible && !isSkate());
}
/* crystals are sorted by distance down the hill, so only the stretch near the rider is touched */
function flakeWindow(z0, z1){
  const a = course.flakeZ; let lo = 0, hi = a.length;
  while(lo < hi){ const m = (lo+hi)>>1; if(a[m] < z0) lo = m+1; else hi = m; }
  let end = lo; while(end < a.length && a[end] < z1) end++;
  return [lo, end];
}
function updateFlakes(t){
  if(!course.flakes.length) return;
  const pulse = 1 + Music.bassLevel()*0.7;
  const z = (state==='title' || state==='over') ? camera.position.z : P.z;
  const [lo, hi] = flakeWindow(z - 20, z + 170);
  for(let i=lo;i<hi;i++){ const f = course.flakes[i]; setGem(i, f, t, f.got ? 0 : pulse); }
  gemsDirty();
}

/* HUD */
const eqBars = []; for(let i=0;i<12;i++){ const b=document.createElement('i'); b.id = 'eq'+i; $('eq').appendChild(b); eqBars.push(b); }
let hudT = 0;
const hudCache = new Map();
function hudSet(id, prop, value){
  const key = id + prop; if(hudCache.get(key) === value) return; hudCache.set(key, value);
  const el = $(id);
  if(prop === 'text') el.textContent = value; else if(prop === 'hidden') el.hidden = value; else el.style[prop] = value;
}
function updateHud(dt){
  hudT += dt; if(hudT < 1/20) return; hudT = 0;
  hudSet('scoreLbl', 'text', run.score.toLocaleString());
  hudSet('comboWrap', 'hidden', !(run.combo>1));
  hudSet('comboLbl', 'text', run.combo>1 ? `COMBO ×${(1+(run.combo-1)*0.5).toFixed(1)}` : '');
  hudSet('altLbl', 'text', Math.round(2600 + P.y).toLocaleString());
  const balancing = !!(state==='ride' && (P.grind || P.manual));
  hudSet('balance', 'hidden', !balancing);
  if(balancing) hudSet('balMark', 'left', `${Math.round(50 + clamp(P.bal,-1,1)*50)}%`);
  hudSet('spdLbl', 'text', String(Math.round(P.speed*3.6)));
  hudSet('progFill', 'width', `${(clamp(P.z/course.L,0,1)*100).toFixed(1)}%`);
  const l = Music.levels;
  eqBars.forEach((b,i) => hudSet('eq'+i, 'height', `${Math.round(8 + (l[i+1]||0)/255*92)}%`));
  renderTricky();
}

/* Procedural animation: every joint chases a target pose; body height rides a spring so landings compress and bounce */
const pose = { h:0.6, hv:0, bend:0.2, twist:-0.35, look:-1.1, tilt:0, tz:0, tx:0, boardX:0,
  arms:[{r:0.55,s:0.15,e:0.45},{r:0.45,s:-0.1,e:0.35}] };
let flailT = 0, flail = null;
function animateRider(dt){
  const t = performance.now()/1000;
  const ls = Math.cos(P.spin) >= 0 ? 1 : -1;        // riding regular or switch
  const air = !P.grounded && state !== 'crash';
  const spdF = clamp(P.speed/30, 0, 1), st = input.turn;
  let H, bend, twist, look, tilt = 0, tz = 0, tx = 0;
  let A;
  const wob = Math.sin(t*7.3)*0.05;
  if(state !== 'crash' && P.grind){
    // grinding: low and quiet, arms out, everything leaning with the balance
    const slide = P.grind.slide;
    H = 0.44; bend = 0.32; twist = (slide ? -0.6 : -0.25)*ls; look = (slide ? -1.4 : -1.05)*ls; tilt = P.bal*0.45;
    A = [{ r:1.55 + P.bal*0.7 + wob, s:0.25, e:0.35 }, { r:1.45 - P.bal*0.7 - wob, s:0.05, e:0.3 }];
  } else if(state === 'crash'){
    flailT -= dt;
    if(flailT <= 0 || !flail){ flailT = 0.14; flail = [0,1].map(() => ({ r:Math.random()*2.6, s:(Math.random()-.5)*3, e:Math.random()*1.6 })); }
    A = flail; H = 0.66; bend = 0.25 + Math.sin(t*11)*0.25; twist = Math.sin(t*9)*0.7; look = -ls;
  } else if(air){
    const g = P.grab, fl = Math.sin(t*8)*0.14;
    const spinAmt = clamp(Math.abs(P.spinVel)/7, 0, 1), flipAmt = clamp(Math.abs(P.flipVel)/5.5, 0, 1);
    H = g ? 0.24 : 0.47 - spinAmt*0.1 - flipAmt*0.22;                       // knees come way up into tricks
    bend = 0.32 + flipAmt*0.6 + (g==='indy' ? 0.78 : 0) + (g==='method' ? 0.10 : 0);
    // the upper body winds ahead of the spin and the arms whip around it
    twist = clamp(P.spinVel*0.13, -1.25, 1.25) - 0.2*ls;
    look = -1.05*ls + clamp(P.spinVel*0.09, -0.8, 0.8);
    A = [{ r:1.25+fl, s:0.25, e:0.3 }, { r:1.1-fl, s:0.1, e:0.35 }];
    if(spinAmt > 0.3) A = [{ r:0.35, s:0.9, e:1.5 }, { r:0.35, s:0.9, e:1.5 }];               // arms tucked in to spin fast
    if(flipAmt > 0.3) A = [{ r:0.25, s:1.5, e:1.0 }, { r:0.25, s:1.5, e:1.0 }];               // hugging the knees
    if(g === 'indy'){ A = [{ r:2.7, s:0.5, e:0.15 }, { r:0.1, s:1.5, e:0.1 }]; tx = 0.5*ls; }  // style arm up, board poked out
    if(g === 'method'){ A = [{ r:0.3, s:-1.2, e:0.2 }, { r:2.5, s:0.6, e:0.2 }]; tz = 0.95; }  // board pulled up behind the back
    if(g === 'tail'){ A = [{ r:2.2, s:0.4, e:0.3 }, { r:0.2, s:-0.7, e:0.15 }]; tx = -0.45; bend = 0.75; }     // back hand to the tail, nose up
    if(g === 'nose'){ A = [{ r:0.15, s:1.45, e:0.1 }, { r:2.3, s:0.3, e:0.3 }]; tx = 0.5; bend = 0.95; }     // front hand to the nose, tail kicked up
    if(P.bt){ H = 0.3; bend = 0.4; A = [{ r:1.4+fl, s:0.4, e:0.5 }, { r:1.3-fl, s:0.2, e:0.5 }]; }   // snowskate flip: knees up, board turns below
  } else {
    const tuck = input.tuck ? 1 : 0, sway = Math.sin(t*1.7)*0.07, breathe = Math.sin(t*2.3)*0.012*(1-spdF);
    H = 0.53 - tuck*0.12 - Math.abs(st)*0.1*(0.4+spdF) + breathe;
    bend = 0.29 + tuck*0.46 + Math.abs(st)*0.14 + spdF*0.06;
    twist = (-0.32 + st*0.32)*ls;                       // shoulders counter-rotate into the carve
    look = (-1.1 + st*0.28)*ls;                         // eyes down the fall line, peeking into the turn
    tilt = st*0.1;
    A = [{ r:0.82-tuck*.3+st*0.35*ls+sway, s:0.2+tuck*0.9, e:0.6+tuck*0.8 },
         { r:0.74-tuck*.3-st*0.35*ls-sway, s:-0.1+tuck*0.95, e:0.5+tuck*0.8 }];
    if(P.press){                                         // press/butter: weight thrown over the nose or tail, arms wide
      const n = P.press === 'nose' ? 1 : -1;
      tx = n*0.34; bend = 0.45; twist = (-0.5 + clamp(P.spinVel*0.08,-0.6,0.6))*ls; H = 0.5;
      A = [{ r:1.35 + wob, s:0.35*n, e:0.3 }, { r:1.2 - wob, s:-0.2*n, e:0.3 }];
    }
    if(P.manual){                                        // snowskate manual: balance point on the tail (or nose)
      const n = P.manual === 'nose' ? 1 : -1;
      tx = n*0.26; bend = 0.25 + (n>0 ? 0.25 : 0); H = 0.52; tilt = P.bal*0.3;
      A = [{ r:1.3 + P.bal*0.6 + wob, s:0.3, e:0.3 }, { r:1.2 - P.bal*0.6 - wob, s:0, e:0.3 }];
    }
    if(P.pushT > 0){                                     // snowskate push: crouch and kick
      const ph = Math.sin(P.pushT*9);
      H = 0.5 + ph*0.06; bend = 0.35; twist = -0.55*ls;
      A = [{ r:0.4, s:0.5 + ph*0.3, e:0.6 }, { r:0.5, s:-0.4 - ph*0.3, e:0.4 }];
    }
  }
  pose.hv += (H - pose.h)*170*dt; pose.hv *= Math.exp(-14*dt); pose.h = clamp(pose.h + pose.hv*dt, 0.22, 0.73);
  const k = 1-Math.exp(-dt*11);
  pose.bend = lerp(pose.bend, bend, k); pose.twist = lerp(pose.twist, twist, k); pose.look = lerp(pose.look, look, k*0.7);
  pose.tilt = lerp(pose.tilt, tilt, k); pose.tz = lerp(pose.tz, tz, k*0.8); pose.tx = lerp(pose.tx, tx, k*0.8);
  // arms ride springs, so they overshoot a little and settle: follow-through instead of snapping to poses
  const stiff = state==='crash' ? 260 : 120, damp = state==='crash' ? 16 : 10;
  for(let i=0;i<2;i++) for(const key of ['r','s','e']){
    const vk = key+'v', a = pose.arms[i];
    a[vk] = ((a[vk] || 0) + (A[i][key] - a[key])*stiff*dt) * Math.exp(-damp*dt);
    a[key] += a[vk]*dt;
  }
  // snowskate flip tricks spin the deck under the feet; the feet lift to let it turn. Grabs pull the board up to the hand.
  let lift = 0, ry = 0, rz = 0;
  if(P.bt){ const e = 1 - Math.pow(1 - Math.min(1, P.bt.prog), 2); ry = P.bt.ry*e; rz = P.bt.rx*e; lift = Math.sin(Math.min(1, P.bt.prog)*Math.PI)*0.34; }
  const g = air && P.grab; pose.gw = lerp(pose.gw || 0, g ? 1 : 0, 1-Math.exp(-dt*(g ? 10 : 14))); if(g) pose.gn = g;
  const G = GRAB_AT[pose.gn || 'indy'];
  rider.applyPose({ h:pose.h, bend:pose.bend, twist:pose.twist, look:pose.look, tilt:pose.tilt, tz:pose.tz, tx:pose.tx, nod:clamp(pose.hv*0.03, -0.12, 0.12), lift, boardLift:0.55, boardY:ry, boardZ:rz, ls, arms:pose.arms, grabW:pose.gw, grabHand:G.hand, grabAt:G.at[ls] });
}
/* which hand goes where (model space, riding regular = 1 / switch = -1) */
const at3 = (x,y,z) => ({ 1:new THREE.Vector3(x,y,z), [-1]:new THREE.Vector3(x,y,-z) });
const GRAB_AT = { indy:{ hand:-1, at:at3(0.14,0.10,-0.02) }, method:{ hand:1, at:at3(-0.15,0.10,0.05) }, tail:{ hand:-1, at:at3(0,0.13,-0.72) }, nose:{ hand:1, at:at3(0,0.13,0.72) } };
/* ---------- Graphics setting ---------- */
const Gfx = { want: store('pp_gfx') || 'auto', slow:false };
const autoTier = () => (isTouch && !bridge) || Gfx.slow ? 'light' : 'high';
function labelGfx(){ $('optGfx').textContent = Gfx.want.toUpperCase(); $('gfxNow').textContent = Gfx.want === 'auto' ? `Auto is using ${quality.name === 'high' ? 'High' : 'Light'} on this device.` : ''; }
function setGfx(want){ Gfx.want = want; store('pp_gfx', want); applyGfx(); if(course) showCourse(); labelGfx(); }
function applyGfx(){ setQuality(Gfx.want === 'auto' ? autoTier() : Gfx.want); FX.setSnowfall(); }

function showCourse(){ applyTreeOption(course); buildCourse(P.z); buildGems(); }
/* behind the menus the rider cruises an open slope */
function toTitle(){
  state = 'title'; run.mode = 'run'; setMood('mountain'); rider.setOutfit(false); titleCourse();
  Object.assign(P, { x:0, z:40, vy:0, speed:9, heading:0, grounded:true, airT:0, spin:0, flip:0, spinVel:0, flipVel:0, lean:0, pitch:0, press:null, grind:null, manual:null, bt:null, grab:null, pushT:0, invuln:0, squash:0, squashV:0 }); P.y = groundH(0, 40);
  showCourse(); FX.reset(); rider.resetScarf();
}
function cruise(dt){
  P.z += P.speed*Math.cos(P.heading)*dt; if(P.z > course.L - 500){ P.z = 40; showCourse(); FX.reset(); rider.resetScarf(); }
  const f = z => titlePath(z), hd = Math.atan(f(P.z+0.5) - f(P.z-0.5)); input.turn = clamp((Math.atan(f(P.z+6.5) - f(P.z+5.5)) - hd)*2.2, -0.8, 0.8); input.tuck = false;
  P.x = f(P.z); P.heading = hd; P.y = groundH(P.x, P.z); P.pitch = lerp(P.pitch, -Math.atan(groundH(P.x, P.z+0.6) - groundH(P.x, P.z-0.6))/1.2, 0.1); P.lean = lerp(P.lean, -input.turn*0.34, 1-Math.exp(-dt*4));
}

/* ---------- Main loop ---------- */
applyGfx(); toTitle();
addEventListener('resize', resize);
let last = performance.now(), speedFx = 0, fish = 0, trickyFx = 0, clock = 0, held = false;
// adaptive resolution: long frames for a couple of seconds draw fewer pixels; it recovers when there's headroom,
// and if even that isn't enough, Auto drops to the Light setting
let perfT = 0, perfN = 0, perfSum = 0, stuck = 0;
function adaptResolution(rawDt){
  perfSum += rawDt; perfN++; perfT += rawDt;
  if(perfT < 2) return;
  const avg = perfSum/perfN*1000; perfT = perfSum = perfN = 0;
  let next = view.pr; const low = Math.max(0.6, view.prMax*0.5);
  if(avg > 19 && view.pr > low) next = Math.max(low, view.pr - (avg > 30 ? 0.35 : 0.15));
  else if(avg < 13.5 && view.pr < view.prMax) next = Math.min(view.prMax, view.pr + 0.1);
  if(avg > 24 && view.pr <= low + 0.01 && Gfx.want === 'auto' && quality.name === 'high'){ if(++stuck >= 2){ Gfx.slow = true; hostLog('Graphics: Auto switched to Light, frames were ' + avg.toFixed(0) + ' ms'); applyGfx(); return; } } else stuck = 0;
  if(next !== view.pr){ view.pr = next; resize(); }
}
function tick(dt){
  clock += dt; U.uTime.value = clock;
  // slow motion while flying off mega ramps and big cliffs
  const tsT = (state==='ride' && !P.grounded && P.bigAir && P.airT > 0.15) ? 0.62 : 1;
  timeScale = lerp(timeScale, tsT, 1-Math.exp(-dt*(tsT<1 ? 6 : 10)));
  const gdt = state==='pause' ? 0 : dt*timeScale;
  if(state==='title') cruise(gdt); else for(let i=0;i<3;i++) step(gdt/3);
  if((state==='ride' || state==='title') && P.grounded) FX.carve(P, input.turn, input.tuck, isSkate(), gdt);
  FX.stepSnow(gdt);
  if(gdt) FX.track(P, P.grounded && (state==='ride' || state==='title'), input.turn, isSkate());
  if(gdt) updateRider(gdt);
  updateFlakes(clock);
  placeCamera(state==='pause' ? 0 : gdt, false);
  if(popTimer>0){ popTimer -= dt; if(popTimer<=0) $('popup').classList.remove('show'); }
  speedFx = lerp(speedFx, state==='ride' && !reduceMotion ? clamp((P.speed-(isSkate() ? 13 : 20))/16, 0, 1) : 0, 1-Math.exp(-dt*4));
  fish = lerp(fish, isSkate() && state!=='title' && state!=='over' ? 0.22 : 0, 1-Math.exp(-dt*3)); trickyFx = lerp(trickyFx, Tricky.on ? 1 : 0, 1-Math.exp(-dt*4));
  U.uRider.value.set(P.x, P.y, P.z);
}
const draw = () => present({ focus:rider.root.position, heading:state==='title' ? 0 : P.heading, speed:speedFx, fish, tricky:trickyFx });
function frame(now){
  requestAnimationFrame(frame); if(held) return;
  const rawDt = Math.max(0, (now-last)/1000), dt = Math.min(0.05, rawDt); last = now;
  if(rawDt < 0.25 && !document.hidden) adaptResolution(rawDt);
  readInput(); tick(dt); stream(P.z);
  const alt = course.yTop!==course.yEnd ? clamp((P.y - course.yEnd)/(course.yTop - course.yEnd),0,1) : 0.5;
  Music.update(dt, { alt, speedN: clamp(P.speed/38,0,1), air: state==='ride' && !P.grounded && P.airT>0.12, airT:P.airT, combo:run.combo, bassPow:pw('bass')>0, tricky:Tricky.on, mode: state==='ride'||state==='crash' ? state : (state==='pause'?'pause':'menu') });
  if(state==='ride'||state==='crash'||state==='pause') updateHud(dt);
  draw();
}
requestAnimationFrame(frame);
showScreen('scrTitle');
window.__pp = { P, get run(){return run;}, get state(){return state;}, get course(){return course;}, startRun, startFree, startSkate, Music, Tricky, Opts, Gfx, renderer, quality,
  // tests: stop the clock, play n seconds with chosen inputs, then draw one frame
  place(x, z, v){ Object.assign(P, { x, z, y:groundH(x,z), speed:v, heading:0, vy:0, grounded:true, invuln:9 }); placeCamera(1, true); popTimer = 0.01; }, hold(on){ held = on; last = performance.now(); }, go(sec, inp){ for(let t=0;t<sec;t+=1/60){ readInput(); Object.assign(input, typeof inp === 'function' ? inp(P, course) : inp); if(input.steer !== undefined) input.turn = -input.steer; tick(1/60); } stream(P.z, true); }, draw(){ updateHud(1); draw(); },
  menu: { navMove, libTabStep, libPage, setLibrary, renderLib, pad(on){ padActive = on; }, get focused(){ return focusables()[menuFocus]; }, get tab(){ return Lib.tab; } } };
