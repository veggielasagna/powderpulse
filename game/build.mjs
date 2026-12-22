// Bundles the game into one self-contained page: PowderPulse/web/index.html (used by the Xbox app and the phone test page).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
const here = dirname(fileURLToPath(import.meta.url)), out = join(here, '../PowderPulse/web');
const r = await build({ entryPoints: [join(here, 'src/entry.js')], bundle: true, minify: !process.argv.includes('--dev'), format: 'iife', target: 'es2021', write: false, legalComments: 'none' });
const js = r.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const font = [400, 500, 600].map(w => `@font-face{font-family:"Chakra Petch";font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${readFileSync(join(here, `node_modules/@fontsource/chakra-petch/files/chakra-petch-latin-${w}-normal.woff2`)).toString('base64')}) format("woff2")}`).join('\n');
const notice = '<!-- three.js: Copyright 2010-2026 three.js authors, MIT License. Chakra Petch: Copyright 2018 The Chakra Petch Project Authors, SIL Open Font License 1.1. -->\n';
const page = readFileSync(join(here, 'index.html'), 'utf8').replace('/*FONT*/', () => font).replace('/*GAME*/', () => js).replace('</body>', () => notice + '</body>');
mkdirSync(out, { recursive: true }); writeFileSync(join(out, 'index.html'), page); console.log('built', (page.length / 1024).toFixed(0) + ' KB');
