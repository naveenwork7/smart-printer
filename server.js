'use strict';
const express = require('express'), multer = require('multer'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { PDFDocument, PageSizes } = require('pdf-lib');
const sharp = require('sharp');

const ON_RENDER = !!process.env.RENDER || process.env.NODE_ENV === 'production';
let AGENT_KEY = process.env.AGENT_KEY || '';
if (!AGENT_KEY || AGENT_KEY === 'change-me') {
  if (ON_RENDER) { console.error('AGENT_KEY is not set. Add it in Render > Environment.'); process.exit(1); }
  AGENT_KEY = 'dev-key'; console.warn('No AGENT_KEY set: using "dev-key" (local development only).');
}
const num = (v, d) => (Number.isFinite(+v) && +v > 0 ? +v : d);
const PORT = num(process.env.PORT, 3000);
const PAYMENT_MODE = process.env.PAYMENT_MODE || 'mock';
const ALLOW_OFFLINE = process.env.ALLOW_OFFLINE === '1';            // let people pay while the shop agent is offline
const PRICE = { bw: num(process.env.PRICE_BW, 2), color: num(process.env.PRICE_COLOR, 10) };
const MAX_MB = num(process.env.MAX_MB, 25), MAX_PAGES = num(process.env.MAX_PAGES, 100);

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILES = path.join(DATA, 'files'), DB = path.join(DATA, 'jobs.json');
fs.mkdirSync(FILES, { recursive: true });
let jobs = {};
try { jobs = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch { jobs = {}; }
const save = () => { fs.writeFileSync(DB + '.tmp', JSON.stringify(jobs)); fs.renameSync(DB + '.tmp', DB); };   // atomic write
const filePath = id => path.join(FILES, id + '.pdf');
for (const f of fs.readdirSync(FILES)) if (!jobs[f.replace(/\.pdf$/, '')]) fs.rm(path.join(FILES, f), () => {}); // drop orphans
const getJob = id => (/^[a-f0-9]{24}$/.test(id) ? jobs[id] : undefined);
const active = j => ['queued', 'printing'].includes(j.status);
const pub = j => ({ id: j.id, ref: j.id.slice(0, 6).toUpperCase(), branch: j.branch, name: j.name, pages: j.pages, copies: j.copies,
  color: j.color, amount: j.amount, status: j.status,
  ahead: j.status === 'queued' ? Object.values(jobs).filter(o => o.branch === j.branch && active(o) && o.paidAt < j.paidAt).length : 0 });

const seen = {};                                                    // branch -> last agent poll
const agentOnline = b => Date.now() - (seen[b] || 0) < 20000;

const hits = new Map();
const limit = (name, max, ms) => (req, res, next) => {
  const k = name + ':' + req.ip, now = Date.now(), h = (hits.get(k) || []).filter(t => now - t < ms);
  if (h.length >= max) return res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
  h.push(now); hits.set(k, h); next();
};
setInterval(() => hits.clear(), 15 * 60e3);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
  next();
});
app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1048576, files: 1 } });

app.get('/healthz', (req, res) => res.send('ok'));
app.get('/api/config', (req, res) => res.json({ demo: PAYMENT_MODE === 'mock', priceBw: PRICE.bw, priceColor: PRICE.color, maxMb: MAX_MB, maxPages: MAX_PAGES }));
app.get('/api/branches/:id', (req, res) => { const on = agentOnline(req.params.id.toUpperCase()); res.json({ online: on, canPay: on || ALLOW_OFFLINE }); });

// ---- Customer ----
app.post('/api/jobs', limit('upload', 15, 10 * 60e3), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose a file to print.' });
    const copies = Math.min(Math.max(parseInt(req.body.copies) || 1, 1), 50);
    const color = req.body.color === 'color';
    const branch = String(req.body.branch || 'MAIN').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40) || 'MAIN';
    let pdf;
    if (req.file.mimetype === 'application/pdf') {
      pdf = await PDFDocument.load(req.file.buffer);
    } else if (['image/jpeg', 'image/png', 'image/webp'].includes(req.file.mimetype)) {
      const jpg = await sharp(req.file.buffer).rotate().resize({ width: 2480, height: 3508, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer();   // .rotate() fixes sideways phone photos
      pdf = await PDFDocument.create();
      const img = await pdf.embedJpg(jpg), land = img.width > img.height;
      const [W, H] = land ? [PageSizes.A4[1], PageSizes.A4[0]] : PageSizes.A4, s = Math.min(W / img.width, H / img.height);
      pdf.addPage([W, H]).drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
    } else return res.status(400).json({ error: 'Only PDF, JPG, PNG and WebP files work. Convert Word files to PDF first.' });

    const pages = pdf.getPageCount();
    if (pages < 1) return res.status(400).json({ error: 'That PDF has no pages.' });
    if (pages > MAX_PAGES) return res.status(400).json({ error: `That file has ${pages} pages. The limit is ${MAX_PAGES}.` });
    const id = crypto.randomBytes(12).toString('hex');
    fs.writeFileSync(filePath(id), await pdf.save());
    const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').replace(/[\u0000-\u001f<>]/g, '').slice(0, 120);
    jobs[id] = { id, branch, name, pages, copies, color, amount: pages * copies * (color ? PRICE.color : PRICE.bw),
      status: 'awaiting_payment', attempts: 0, created: Date.now(), updated: Date.now() };
    save(); res.json(pub(jobs[id]));
  } catch (e) {
    res.status(400).json({ error: 'That file could not be read. It may be damaged or password-protected.' });
  }
});

app.post('/api/jobs/:id/pay', limit('pay', 20, 10 * 60e3), (req, res) => {
  const j = getJob(req.params.id);
  if (!j) return res.status(404).json({ error: 'Job not found.' });
  if (PAYMENT_MODE !== 'mock') return res.status(501).json({ error: 'Live payments are not connected yet.' });
  if (j.status === 'awaiting_payment') {
    if (!agentOnline(j.branch) && !ALLOW_OFFLINE) return res.status(409).json({ error: 'This printer is offline. Ask the shop to open the Smart Printer app.' });
    j.status = 'queued'; j.paidAt = Date.now(); j.updated = Date.now(); save();
  }
  res.json(pub(j));
});
app.get('/api/jobs/:id', limit('get', 200, 60e3), (req, res) => { const j = getJob(req.params.id); j ? res.json(pub(j)) : res.status(404).json({ error: 'Job not found.' }); });

// ---- Shop agent ----
const keyBuf = Buffer.from(AGENT_KEY);
const agentOnly = (req, res, next) => {
  const k = Buffer.from(req.get('x-agent-key') || '');
  k.length === keyBuf.length && crypto.timingSafeEqual(k, keyBuf) ? next() : res.status(401).json({ error: 'Bad agent key.' });
};
app.get('/api/agent/jobs', agentOnly, (req, res) => {
  const branch = String(req.query.branch || 'MAIN').toUpperCase(); seen[branch] = Date.now();
  res.json(Object.values(jobs).filter(j => j.status === 'queued' && j.branch === branch).sort((a, b) => a.paidAt - b.paidAt).map(pub));
});
app.get('/api/agent/jobs/:id/file', agentOnly, (req, res) => { const j = getJob(req.params.id); j && active(j) ? res.sendFile(filePath(j.id)) : res.sendStatus(404); });
app.post('/api/agent/jobs/:id/status', agentOnly, (req, res) => {
  const j = getJob(req.params.id), s = req.body.status;
  if (!j || !active(j) || !['printing', 'done', 'failed'].includes(s)) return res.sendStatus(409);
  if (s === 'printing') j.attempts++;
  j.status = s; j.updated = Date.now();
  if (s === 'done') fs.rm(filePath(j.id), () => {});               // the document is deleted as soon as it prints
  save(); res.json(pub(j));
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `That file is over ${MAX_MB} MB. Try a smaller one.` : 'Upload failed. Try again.' });
  console.error(err); res.status(err.status || 500).json({ error: 'Something went wrong. Try again.' });
});

setInterval(() => {                                                // housekeeping
  const now = Date.now();
  for (const j of Object.values(jobs)) {
    if (j.status === 'printing' && now - j.updated > 5 * 60e3) { j.status = j.attempts >= 3 ? 'failed' : 'queued'; j.updated = now; }
    if (j.status === 'queued' && now - j.paidAt > 48 * 3600e3) { j.status = 'failed'; j.updated = now; }
    if (['awaiting_payment', 'done', 'failed'].includes(j.status) && now - j.updated > 24 * 3600e3) { fs.rm(filePath(j.id), () => {}); delete jobs[j.id]; }
  }
  save();
}, 60e3);

app.listen(PORT, () => console.log(`Smart Printer on :${PORT} | payments: ${PAYMENT_MODE} | data: ${DATA}`));
