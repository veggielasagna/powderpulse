// Wait for the lettering (signs are drawn with it), then start.
const go = () => import('./main.js').catch(e => { const n = document.getElementById('errNote'); n.textContent = 'Something went wrong: ' + (e && e.message || e); n.hidden = false; setTimeout(() => { throw e; }); });
Promise.race([document.fonts.load('600 80px "Chakra Petch"').catch(() => {}), new Promise(r => setTimeout(r, 1500))]).then(go, go);
