import { watchRoutes } from "./routes/watch.js";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { openDb } from "./db/migrate.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./routes/auth.js";
import { ringIngestRoutes } from "./routes/ring-ingest.js";
import { agentEventsRoutes } from "./routes/agent-events.js";
import { agentDeliveryRoutes } from "./routes/agent-claim.js";
import { agentRepliesRoutes } from "./routes/agent-replies.js";
import { provisionRoutes } from "./routes/provision.js";
import { dashboardApiRoutes } from "./routes/dashboard-api.js";
import { mcpRoutes } from "./routes/mcp.js";
import { DeliveryStreamHub } from "./services/queue/stream.js";
import { McpEventsService } from "./services/mcp-events.js";
import { expirePendingDeliveries } from "./services/queue/expire.js";
import { ShutdownManager } from "./services/shutdown.js";

export function createApp() {
  const webRoot = fileURLToPath(new URL("../dist-web", import.meta.url));
  const webIndex = fileURLToPath(new URL("../dist-web/index.html", import.meta.url));
  const config = loadConfig();
  const db = openDb(config.databaseUrl);
  void expirePendingDeliveries(db, config).catch((error) => console.error("expiration cleanup failed", error));
  const hub = new DeliveryStreamHub();
  const mcpEvents = new McpEventsService(db, config, hub);
  let draining = false;
  const app = new Hono();
  const mcp = mcpRoutes(db, config, mcpEvents, () => draining);

  const watch = watchRoutes(db, config, () => draining, process.env.WATCH_PUBLISHER_SHA256);
  app.route("/api/watch", watch.app);
  app.get("/watch/pair", c => {
    c.header("Cache-Control", "no-store");
    c.header("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    return c.html(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Pair Sarf</title><h2>Pair Sarf</h2>
      <p>Paste the same 15-minute code once in Now and once in Reply. Never enter an agent token.</p>
      <input id="code" type="password" autocomplete="off" maxlength="16" placeholder="16-character code">
      <button id="pair">Pair</button><p id="error"></p>
      <script>document.getElementById("pair").onclick=function(){
        var code=document.getElementById("code").value.trim();
        if(/^[a-zA-Z0-9_-]{16}$/.test(code))location.href="pebblejs://close#"+code;
        else document.getElementById("error").textContent="Check the code.";
      }</script>`);
  });
  for (const name of ["sarf-now.pbw", "sarf-reply.pbw"]) {
    const path = fileURLToPath(new URL("../watch/" + name, import.meta.url));
    app.get("/watch/" + name, async (c, next) => {
      await next();
      c.header("Content-Type", "application/pbw");
      c.header("Content-Disposition", 'attachment; filename="' + name + '"');
      c.header("X-Content-Type-Options", "nosniff");
      c.header("Cache-Control", "no-cache");
    }, serveStatic({ path }));
  }
  app.route("/", healthRoutes(() => draining));
  app.route("/api/auth", authRoutes(db, config));
  app.route("/api/ring", ringIngestRoutes(db, config, hub, () => draining));
  app.route("/api/agent", agentEventsRoutes(db, config, hub));
  app.route("/api/agent", agentDeliveryRoutes(db, config, () => draining));
  app.route("/api/agent", agentRepliesRoutes(db, config));
  app.route("/api/provision", provisionRoutes(db, config));
  app.route("/api/dashboard", dashboardApiRoutes(db, config));
  app.route("/mcp", mcp.app);
  app.use("/assets/*", serveStatic({ root: webRoot }));
  app.get("*", serveStatic({ path: webIndex }));

  const expirationInterval = setInterval(() => {
    watch.sweep();
    void expirePendingDeliveries(db, config).catch((error) => console.error("expiration cleanup failed", error));
  }, 60_000);
  return {
    app,
    config,
    db,
    hub,
    setDraining(value: boolean) {
      draining = value;
      if (value) hub.markDraining();
    },
    close() {
      clearInterval(expirationInterval);
      mcpEvents.close();
      void mcp.close();
      db.close();
    }
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const runtime = createApp();
  const server = serve({ fetch: runtime.app.fetch, port: runtime.config.port }, ({ port }) => {
    console.log(`Pebble Agent Gateway listening on http://localhost:${port}`);
  });
  const shutdown = new ShutdownManager(server, runtime.db, runtime.config, runtime.hub);
  shutdown.install();
}
