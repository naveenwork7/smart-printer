// Runs on the Windows PC next to the printer. Polls the server and prints paid jobs.
const fs = require('fs'), os = require('os'), path = require('path');
if (process.platform !== 'win32') { console.error('The agent runs on Windows (it uses pdf-to-printer). Run it on the shop PC.'); process.exit(1); }
const { print, getPrinters } = require('pdf-to-printer');

const SERVER = (process.env.SERVER_URL || 'http://localhost:3000').replace(/\/$/, '');
const KEY = process.env.AGENT_KEY || 'dev-key';
const BRANCH = (process.env.BRANCH || 'MAIN').toUpperCase();
const PRINTER = process.env.PRINTER || '';                          // blank = Windows default printer
const H = { 'x-agent-key': KEY, 'content-type': 'application/json' };
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

const setStatus = async (id, status) =>
  (await fetch(`${SERVER}/api/agent/jobs/${id}/status`, { method: 'POST', headers: H, body: JSON.stringify({ status }) })).ok;

async function handle(j) {
  const tmp = path.join(os.tmpdir(), `sp-${j.id}.pdf`);
  try {
    if (!(await setStatus(j.id, 'printing'))) return;              // job was taken or cancelled
    const r = await fetch(`${SERVER}/api/agent/jobs/${j.id}/file`, { headers: H });
    if (!r.ok) throw new Error('download failed (' + r.status + ')');
    fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    const opts = { monochrome: !j.color }; if (PRINTER) opts.printer = PRINTER;
    for (let i = 0; i < j.copies; i++) await print(tmp, opts);      // one pass per copy
    await setStatus(j.id, 'done'); log('printed', j.name, `(${j.pages}p x${j.copies}, ${j.color ? 'colour' : 'b&w'})`);
  } catch (e) {
    console.error('FAILED', j.name, e.message); await setStatus(j.id, 'failed').catch(() => {});
  } finally { fs.rm(tmp, () => {}); }
}

async function loop() {
  let wait = 3000;
  try {
    const r = await fetch(`${SERVER}/api/agent/jobs?branch=${encodeURIComponent(BRANCH)}`, { headers: H });
    if (r.status === 401) { console.error('The server rejected AGENT_KEY. Check it matches the key on Render.'); wait = 15000; }
    else for (const j of await r.json()) await handle(j);
  } catch { console.error('Server unreachable, retrying…'); wait = 10000; }
  setTimeout(loop, wait);
}

(async () => {
  try {
    const names = (await getPrinters()).map(p => p.name);
    console.log('Printers found:\n - ' + names.join('\n - '));
    if (PRINTER && !names.includes(PRINTER)) { console.error(`\nPrinter "${PRINTER}" not found. Set PRINTER to one of the names above.`); process.exit(1); }
  } catch (e) { console.warn('Could not list printers:', e.message); }
  log(`Smart Printer agent running: branch ${BRANCH} -> ${SERVER} | printer: ${PRINTER || 'Windows default'}`);
  loop();
})();
