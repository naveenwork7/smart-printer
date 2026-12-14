const express = require('express'), multer = require('multer'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { PDFDocument, PageSizes } = require('pdf-lib');

const PORT = process.env.PORT || 3000;
const AGENT_KEY = process.env.AGENT_KEY || 'change-me';
const PAYMENT_MODE = process.env.PAYMENT_MODE || 'mock';          // 'mock' now; wire Cashfree for live
const PRICE = { bw: +process.env.PRICE_BW || 2, color: +process.env.PRICE_COLOR || 10 }; // Rs per page
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILES = path.join(DATA, 'files'), DB = path.join(DATA, 'jobs.json');
fs.mkdirSync(FILES, { recursive: true });

let jobs = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : {};
const save = () => fs.writeFileSync(DB, JSON.stringify(jobs));
const filePath = id => path.join(FILES, id + '.pdf');
const pub = j => ({ id: j.id, branch: j.branch, name: j.name, pages: j.pages, copies: j.copies, color: j.color, amount: j.amount, status: j.status });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---- Customer API ----
app.post('/api/jobs', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose a file to print.' });
    const copies = Math.min(Math.max(parseInt(req.body.copies) || 1, 1), 50);
    const color = req.body.color === 'color';
    const m = req.file.mimetype;
    let pdf;
    if (m === 'application/pdf') {
      pdf = await PDFDocument.load(req.file.buffer);
    } else if (m === 'image/jpeg' || m === 'image/png') {
      pdf = await PDFDocument.create();
      const img = m === 'image/png' ? await pdf.embedPng(req.file.buffer) : await pdf.embedJpg(req.file.buffer);
      const [W, H] = PageSizes.A4, s = Math.min(W / img.width, H / img.height);
      pdf.addPage(PageSizes.A4).drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
    } else return res.status(400).json({ error: 'Only PDF, JPG and PNG files are supported.' });

    const pages = pdf.getPageCount(), id = crypto.randomBytes(6).toString('hex');
    fs.writeFileSync(filePath(id), await pdf.save());
    jobs[id] = { id, branch: String(req.body.branch || 'MAIN').slice(0, 40), name: req.file.originalname.slice(0, 120),
      pages, copies, color, amount: pages * copies * (color ? PRICE.color : PRICE.bw),
      status: 'awaiting_payment', created: Date.now(), updated: Date.now() };
    save();
    res.json(pub(jobs[id]));
  } catch (e) {
    res.status(400).json({ error: 'That file could not be read. It may be damaged or password-protected.' });
  }
});

app.post('/api/jobs/:id/pay', (req, res) => {
  const j = jobs[req.params.id];
  if (!j) return res.status(404).json({ error: 'Job not found.' });
  if (PAYMENT_MODE !== 'mock') return res.status(501).json({ error: 'Live payments are not connected yet.' });
  if (j.status === 'awaiting_payment') { j.status = 'queued'; j.updated = Date.now(); save(); }
  res.json(pub(j));
});

app.get('/api/jobs/:id', (req, res) => {
  const j = jobs[req.params.id];
  j ? res.json(pub(j)) : res.status(404).json({ error: 'Job not found.' });
});

// ---- Shop agent API ----
const agentOnly = (req, res, next) => req.get('x-agent-key') === AGENT_KEY ? next() : res.status(401).json({ error: 'Bad agent key.' });

app.get('/api/agent/jobs', agentOnly, (req, res) => {
  const branch = String(req.query.branch || 'MAIN');
  res.json(Object.values(jobs).filter(j => j.status === 'queued' && j.branch === branch).sort((a, b) => a.created - b.created).map(pub));
});
app.get('/api/agent/jobs/:id/file', agentOnly, (req, res) => {
  const j = jobs[req.params.id];
  if (!j || !['queued', 'printing'].includes(j.status)) return res.sendStatus(404);
  res.sendFile(filePath(j.id));
});
app.post('/api/agent/jobs/:id/status', agentOnly, (req, res) => {
  const j = jobs[req.params.id], s = req.body.status;
  if (!j || !['printing', 'done', 'failed'].includes(s)) return res.sendStatus(400);
  j.status = s; j.updated = Date.now();
  if (s === 'done') fs.rm(filePath(j.id), () => {});   // documents are deleted right after printing
  save(); res.json(pub(j));
});

// ---- Housekeeping: delete stale files, requeue jobs stuck in "printing" ----
setInterval(() => {
  const now = Date.now();
  for (const j of Object.values(jobs)) {
    if (j.status === 'printing' && now - j.updated > 5 * 60e3) { j.status = 'queued'; j.updated = now; }
    if (['awaiting_payment', 'done', 'failed'].includes(j.status) && now - j.updated > 24 * 3600e3) {
      fs.rm(filePath(j.id), () => {}); delete jobs[j.id];
    }
  }
  save();
}, 10 * 60e3);

app.listen(PORT, () => console.log(`Smart Printer server on :${PORT} (payments: ${PAYMENT_MODE})`));
