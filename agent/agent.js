// Runs on the Windows PC next to the printer. Polls the server, prints paid jobs.
const { print } = require('pdf-to-printer');
const fs = require('fs'), os = require('os'), path = require('path');

const SERVER = (process.env.SERVER_URL || 'http://localhost:3000').replace(/\/$/, '');
const KEY = process.env.AGENT_KEY || 'change-me';
const BRANCH = (process.env.BRANCH || 'MAIN').toUpperCase();
const PRINTER = process.env.PRINTER || undefined;           // blank = Windows default printer
const H = { 'x-agent-key': KEY, 'content-type': 'application/json' };
const busy = new Set();

const setStatus = (id, status) =>
  fetch(`${SERVER}/api/agent/jobs/${id}/status`, { method: 'POST', headers: H, body: JSON.stringify({ status }) });

async function handle(j) {
  const tmp = path.join(os.tmpdir(), `sp-${j.id}.pdf`);
  try {
    await setStatus(j.id, 'printing');
    const r = await fetch(`${SERVER}/api/agent/jobs/${j.id}/file`, { headers: H });
    if (!r.ok) throw new Error('download failed: ' + r.status);
    fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    await print(tmp, { printer: PRINTER, copies: j.copies, monochrome: !j.color });
    await setStatus(j.id, 'done');
    console.log(new Date().toLocaleTimeString(), 'printed', j.name, `(${j.pages}p x${j.copies})`);
  } catch (e) {
    console.error('FAILED', j.id, e.message);
    await setStatus(j.id, 'failed').catch(() => {});
  } finally { fs.rm(tmp, () => {}); busy.delete(j.id); }
}

async function poll() {
  try {
    const r = await fetch(`${SERVER}/api/agent/jobs?branch=${encodeURIComponent(BRANCH)}`, { headers: H });
    if (r.status === 401) return console.error('Server rejected AGENT_KEY.');
    for (const j of await r.json()) if (!busy.has(j.id)) { busy.add(j.id); await handle(j); }
  } catch (e) { console.error('Server unreachable, retrying…'); }
}
console.log(`Smart Printer agent: branch ${BRANCH} -> ${SERVER}, printer: ${PRINTER || 'Windows default'}`);
setInterval(poll, 3000); poll();
