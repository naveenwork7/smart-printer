# Smart Printer

Customer scans a branch QR, uploads PDF/JPG/PNG/WebP, sees the price, pays, and the shop's desktop agent prints it.

    server.js + public/   customer site + API (deploys to Render)
    agent/                Windows agent for the shop PC

## Deploy on Render
1. Push this folder to GitHub.
2. Render > New > Blueprint > pick the repo. `render.yaml` creates the web service, a 1 GB disk and a random AGENT_KEY.
   (Free plan: set `plan: free` and delete the `disk` block and `DATA_DIR`. Jobs are lost on restart.)
3. Open the service > Environment, copy AGENT_KEY.

## Shop PC (Windows, Node 18+)
Edit `agent/start-agent.bat` (SERVER_URL, AGENT_KEY, BRANCH, optional PRINTER) and double-click it.
The site shows "Printer online" while the agent runs. Customers cannot pay while it is offline.

## QR code
`https://YOUR-SERVICE.onrender.com/?branch=MAIN`. One per shop; BRANCH in the agent must match.

## Settings (Environment)
AGENT_KEY (required), PRICE_BW (2), PRICE_COLOR (10), MAX_MB (25), MAX_PAGES (100), ALLOW_OFFLINE (1 = allow paying while agent is offline), PAYMENT_MODE.

## Still to build
PAYMENT_MODE=mock charges nothing: anyone can print free. Add Cashfree + a verified webhook in `/api/jobs/:id/pay` before going live.
DOCX files, page ranges, duplex, refunds, shop dashboard.
