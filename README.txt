CHESS ROOM - UPDATED FRONTEND

Files:
- index.html
- config.js

Before publishing:
1. Deploy the Cloudflare Worker backend.
2. Copy its HTTPS workers.dev URL.
3. Open config.js and replace REPLACE_WITH_YOUR_BACKEND_WORKER_URL with that URL.
   Example:
   window.CHESS_BACKEND_URL = "https://your-worker.your-account.workers.dev";
4. Publish index.html and config.js together at the root of your frontend site
   (for example, your Cloudflare Pages project or GitHub-connected deployment).

The frontend uses /api/create to create a room and /ws/ROOMCODE to connect players.
The backend must expose those routes and allow the frontend site's origin.
