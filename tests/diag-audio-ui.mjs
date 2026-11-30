// Screen lock / background: the session must pause, not end.
// Run after `npm run build`: node tests/screen-lock.mjs
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('../dist/', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain' };
const server = createServer(async (req, res) => { try { const path = decodeURIComponent(req.url.split('?')[0]); const name = path === '/' ? 'index.html' : path.slice(1); if (name.includes('..')) { res.writeHead(400).end(); return; } res.setHeader('Content-Type', types[extname(name)] || 'application/octet-stream'); res.end(await readFile(join(root, name))); } catch { res.writeHead(404).end(); } }).listen(4182, '127.0.0.1');


const MOCK_WORKER = `
let seen=false,n=0;
self.onmessage=(e)=>{const m=e.data||{};
 if(m.type==='init'){self.postMessage({type:'ready'});return}
 if(m.type==='audio'){n++;if(!seen){seen=true;self.postMessage({type:'event',event:{type:'verse_match',surah:1,ayah:4,surah_name:'الفاتحة'}});setTimeout(()=>{self.postMessage({type:'event',event:{type:'word_progress',surah:1,ayah:4,word_index:2,matched_indices:[0,1,2]}});setTimeout(()=>{self.postMessage({type:'event',event:{type:'word_issues',surah:1,ayah:4,words:[0,1],cleared:[]}});},400)},300)}return}
 if(m.type==='get_audio'){self.postMessage({type:'audio_export',blob:new Blob([new Uint8Array(100)],{type:'audio/wav'})});return}
 if(m.type==='stop'){self.postMessage({type:'final_check_started',planned:1});self.postMessage({type:'stopped'});setTimeout(()=>{self.postMessage({type:'event',event:{type:'word_verdicts',surah:1,ayah:4,words:[{w:0,state:'skipped',gop:-8,gopNone:-5,repGain:0,vowelErrors:0},{w:1,state:'wrong',gop:-9,gopNone:-12,repGain:0,vowelErrors:0},{w:2,state:'ok',gop:.8,gopNone:.2,repGain:0,vowelErrors:0}]}});self.postMessage({type:'event',event:{type:'rescore_done',reason:'final',planned:1,coveredAyahs:1,budgetSkipped:0,round:1}});self.postMessage({type:'final_check_done'})},800);return}
 if(m.type==='check_more'){self.postMessage({type:'final_check_started',planned:0});setTimeout(()=>self.postMessage({type:'final_check_done'}),600);return}
};`;

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const ctx = await browser.newContext({ viewport: { width: 430, height: 900 }, deviceScaleFactor: 2, serviceWorkers: 'block', permissions: ['microphone'] });
const page = await ctx.newPage(); await page.addInitScript(()=>{window.__shared=null;navigator.canShare=()=>true;navigator.share=async d=>{window.__shared=d.files.map(f=>f.name+':'+f.size)}}); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
await page.route('**/asr-worker-*.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK_WORKER }));
await page.goto('http://127.0.0.1:4182/?diag=1', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
const results=[]; const check=(n,ok,d='')=>{results.push(ok);console.log((ok?'PASS ':'FAIL ')+n+(d?' - '+d:''))};
check('diag badge visible with build id', /DIAG · \S+/.test(await page.locator('#diagBadge').innerText()));
await page.click('.tabbar [data-view=settings]');check('settings shows build stamp', (await page.locator('#buildStamp').innerText()).includes('رقم النسخة'), await page.locator('#buildStamp').innerText());
await page.screenshot({path:'/tmp/diag-stamp.png'});
await page.click('.tabbar [data-view=practice]'); await page.click('#loadAsr');
await page.waitForFunction(()=>!document.getElementById('startFollow').disabled,{timeout:15000});
await page.click('#followFeatureStart'); await page.waitForFunction(()=>!document.getElementById('stopRec').disabled,{timeout:15000}); await page.waitForTimeout(3000);
const pill=await page.evaluate(()=>{const p=document.getElementById('diagRecPill');return p&&!p.hidden?p.textContent:null});check('recording pill visible while capturing', !!pill&&pill.includes('بيتسجّل'), pill);
await page.screenshot({path:'/tmp/diag-rec.png'});
await page.click('#stopRec');
await page.waitForTimeout(500);check('pill hidden after stop', await page.evaluate(()=>document.getElementById('diagRecPill')?.hidden===true));
await page.waitForFunction(()=>document.getElementById('sessionSummaryDialog')?.open,{timeout:15000});
await page.waitForFunction(()=>!document.querySelector('#sessionSummaryContent .session-bg-note'),{timeout:15000}); await page.waitForTimeout(600);
const info=()=>page.evaluate(()=>({h:document.querySelector('.session-summary-headline')?.textContent,red:document.querySelectorAll('#sessionSummaryContent .recitation-history-words .error').length,yellow:document.querySelectorAll('#sessionSummaryContent .recitation-history-words .possible').length,btns:document.querySelectorAll('#sessionSummaryContent .mistake-ok').length}));

const sel='#sessionSummaryContent .diag-audio';
check('visible save-audio button in summary', await page.locator(sel).isVisible());
await page.screenshot({path:'/tmp/diag-btn.png'});
await page.click(sel); await page.waitForTimeout(600);
check('first tap prepares file', (await page.locator(sel).innerText()).includes('جاهز'), await page.locator(sel).innerText());
await page.evaluate(s=>document.querySelector(s).click(),sel); await page.waitForTimeout(600);
const sh=await page.evaluate(()=>window.__shared);
check('second tap opens share sheet with wav', Array.isArray(sh)&&sh[0]?.startsWith('rattil-session.wav'), JSON.stringify(sh));
check('no page errors', errors.length===0, errors.join('|'));
await page.evaluate(()=>{const h=JSON.parse(localStorage.getItem('rattil-recitation-history')||'[]');h[0].startedAt=1;localStorage.setItem('rattil-recitation-history',JSON.stringify(h))});
await page.reload({waitUntil:'domcontentloaded'});await page.waitForTimeout(1500);
await page.click('.tabbar [data-view=practice]');
const row=page.locator('.recitation-history-entry summary').first();await row.click();await page.locator('.recitation-history-entry button:has-text("عرض ملخص الجلسة")').first().click();await page.waitForTimeout(800);
check('history summary shows disabled button with explanation', await page.locator(sel).isDisabled() && (await page.locator('.diag-audio-note').innerText()).includes('مش متاح'));
await page.screenshot({path:'/tmp/diag-hist.png'});
await browser.close(); server.close();
console.log(results.filter(Boolean).length+'/'+results.length); if(results.includes(false)) process.exitCode=1;
