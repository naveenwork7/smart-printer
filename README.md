# Smart Printer — cloud print system

Customer scans a branch QR → uploads PDF/JPG/PNG → sees price → pays → the desktop agent at the shop prints it.

    public/ + server.js   customer website + API (deploy to Render)
    agent/                Windows desktop agent (runs next to the printer)

## 1. Run the server
    npm install
    AGENT_KEY=pick-a-long-secret npm start        # http://localhost:3000/?branch=MAIN

Env vars: AGENT_KEY, PRICE_BW (default 2), PRICE_COLOR (default 10), PAYMENT_MODE (mock), DATA_DIR, PORT.

## 2. Run the shop agent (Windows, Node 18+)
    cd agent && npm install
    set SERVER_URL=https://your-app.onrender.com
    set AGENT_KEY=pick-a-long-secret
    set BRANCH=MAIN
    set PRINTER=HP LaserJet        (optional; default printer if blank)
    npm start

## 3. Deploy on Render
New Web Service from your GitHub repo. Build: `npm install`. Start: `npm start`.
Set AGENT_KEY. Add a persistent disk and set DATA_DIR to its mount path (e.g. /var/data).

## 4. Branch QR codes
Make a QR for `https://your-app.onrender.com/?branch=MAIN` (one per shop/kiosk, same BRANCH value as that shop's agent).

## Not built yet
- Live payments: PAYMENT_MODE=mock marks jobs paid without charging. Add Cashfree order creation + a verified webhook in `/api/jobs/:id/pay`.
- DOCX/Word files (needs LibreOffice conversion on the server), page ranges, duplex.
- Refunds for failed jobs, shop dashboard, Electron/installer packaging for the agent.
