import "./env.js";
import { createApp } from "./app.js";
import { createDb } from "./db.js";

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || "0.0.0.0";

const db = createDb();
await db.init();

const app = createApp(db);
app.listen(PORT, HOST, () => {
  console.log(`[homelab-node-ts-backend] listening on http://${HOST}:${PORT} (db=${db.engine})`);
});
