(() => {
const $ = id => document.getElementById(id), show = n => ['s1', 's2', 's3'].forEach(s => $(s).hidden = s !== 's' + n);
const branch = (new URLSearchParams(location.search).get('branch') || 'MAIN').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40) || 'MAIN';
const store = { get() { try { return JSON.parse(localStorage.getItem('sp_job')); } catch { return null; } },
  set(v) { try { v ? localStorage.setItem('sp_job', JSON.stringify(v)) : localStorage.removeItem('sp_job'); } catch {} } };
const TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
let cfg = { maxMb: 25 }, canPay = false, file = null, job = null, copies = 1, timer = null;

// ---- printer status chip ----
async function checkBranch() {
  try { const d = await (await fetch('/api/branches/' + branch)).json(); canPay = d.canPay;
    $('chip').dataset.state = d.online ? 'on' : 'off'; $('chipText').textContent = (d.online ? 'Printer online' : 'Printer offline') + ' · ' + branch;
  } catch { $('chip').dataset.state = 'off'; $('chipText').textContent = 'No connection'; canPay = false; }
  syncPay();
}
function syncPay() { $('pay').disabled = !canPay; if (!$('s2').hidden) $('e2').textContent = canPay ? '' : 'This printer is offline. Ask the shop to open the Smart Printer app.'; }

// ---- choose file ----
function setFile(f) {
  $('e1').textContent = ''; if (!f) return;
  const type = TYPES[(f.name.split('.').pop() || '').toLowerCase()] || f.type;
  if (!Object.values(TYPES).includes(type)) return err('Only PDF, JPG, PNG and WebP files work. Convert Word files to PDF first.');
  if (f.size > cfg.maxMb * 1048576) return err(`That file is over ${cfg.maxMb} MB. Try a smaller one.`);
  file = new File([f], f.name, { type }); $('drop').classList.add('has');
  $('dropTitle').textContent = f.name; $('dropHint').textContent = (f.size / 1048576 >= 1 ? (f.size / 1048576).toFixed(1) + ' MB' : Math.ceil(f.size / 1024) + ' KB') + ' · tap to change';
  $('go').disabled = false;
}
const err = m => { $('e1').textContent = m; };
$('file').onchange = () => setFile($('file').files[0]);
['dragenter', 'dragover'].forEach(e => $('drop').addEventListener(e, ev => { ev.preventDefault(); $('drop').classList.add('over'); }));
['dragleave', 'drop'].forEach(e => $('drop').addEventListener(e, ev => { ev.preventDefault(); $('drop').classList.remove('over'); }));
$('drop').addEventListener('drop', ev => setFile(ev.dataTransfer.files[0]));
$('minus').onclick = () => { copies = Math.max(1, copies - 1); $('copies').textContent = copies; };
$('plus').onclick = () => { copies = Math.min(50, copies + 1); $('copies').textContent = copies; };

$('go').onclick = async () => {
  const fd = new FormData(); fd.append('file', file); fd.append('branch', branch); fd.append('copies', copies);
  fd.append('color', document.querySelector('[name=color]:checked').value);
  $('go').disabled = true; $('go').textContent = 'Uploading…'; err('');
  try { const r = await fetch('/api/jobs', { method: 'POST', body: fd }), d = await r.json(); if (!r.ok) throw new Error(d.error);
    job = d; store.set({ id: d.id, branch }); receipt(d); show(2); syncPay();
  } catch (e) { err(e.message === 'Failed to fetch' ? 'No connection. Check your internet and try again.' : e.message); }
  $('go').textContent = 'See price'; $('go').disabled = !file;
};
function receipt(d) {
  $('rName').textContent = d.name; $('rPages').textContent = `${d.pages} × ${d.copies}`;
  $('rColor').textContent = d.color ? 'Colour' : 'Black and white'; $('rTotal').textContent = '₹' + d.amount;
}
$('back').onclick = () => { store.set(null); show(1); };
$('pay').onclick = async () => {
  $('pay').disabled = true; $('e2').textContent = '';
  try { const r = await fetch(`/api/jobs/${job.id}/pay`, { method: 'POST' }), d = await r.json(); if (!r.ok) throw new Error(d.error);
    job = d; show(3); track();
  } catch (e) { $('e2').textContent = e.message === 'Failed to fetch' ? 'No connection. Try again.' : e.message; }
  syncPay();
};

// ---- live status ----
const COPY = {
  queued: d => ['You are in the queue', d.ahead ? `${d.ahead} ${d.ahead > 1 ? 'jobs are' : 'job is'} ahead of you.` : 'You are next.'],
  printing: () => ['Printing now', 'Stay close. Your pages are coming out.'],
  done: () => ['Collect your pages', 'Take them from the printer tray.'],
  failed: d => ['Printing failed', `Show reference ${d.ref} to the shop for a refund.`] };
function paint(d) {
  $('s3').dataset.stage = d.status; $('sName').textContent = d.name; $('sMeta').textContent = `${d.pages} page${d.pages > 1 ? 's' : ''} × ${d.copies}`;
  const [t, x] = (COPY[d.status] || COPY.queued)(d); $('stTitle').textContent = t; $('stText').textContent = x;
  $('stamp').textContent = d.status === 'failed' ? 'Failed' : 'Printed';
}
function track() {
  clearInterval(timer);
  const tick = async () => {
    if (document.hidden) return;
    try { const r = await fetch('/api/jobs/' + job.id); if (!r.ok) { store.set(null); return location.reload(); }
      const d = await r.json(); paint(d);
      if (d.status === 'done' || d.status === 'failed') { clearInterval(timer); $('again').hidden = false; store.set(null); }
    } catch {}
  };
  tick(); timer = setInterval(tick, 2500);
}
$('again').onclick = () => { file = null; $('file').value = ''; $('drop').classList.remove('has'); $('dropTitle').textContent = 'Drop a file here or tap to choose';
  $('dropHint').textContent = 'PDF, JPG, PNG or WebP'; $('go').disabled = true; $('again').hidden = true; $('s3').dataset.stage = 'queued'; show(1); };

// ---- start ----
(async () => {
  try { cfg = await (await fetch('/api/config')).json(); $('demo').hidden = !cfg.demo;
    $('pBw').textContent = `₹${cfg.priceBw} per page`; $('pColor').textContent = `₹${cfg.priceColor} per page`; } catch {}
  checkBranch(); setInterval(checkBranch, 15000);
  const s = store.get();                                           // pick up where the customer left off after a refresh
  if (s && s.branch === branch) try {
    const r = await fetch('/api/jobs/' + s.id); if (!r.ok) return store.set(null); job = await r.json();
    if (job.status === 'awaiting_payment') { receipt(job); show(2); syncPay(); } else { show(3); paint(job); track(); }
  } catch {}
})();
})();
