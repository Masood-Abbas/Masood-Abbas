import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPortfolioMcpServer } from "./mcp/server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const port = Number.parseInt(process.env.MCP_PORT ?? "3100", 10);
const host = process.env.MCP_HOST?.trim() || "127.0.0.1";
const configuredBaseUrl = process.env.MCP_BASE_URL?.trim() || `http://${host}:${port}`;
const baseUrl = new URL(configuredBaseUrl);

if (baseUrl.pathname !== "/" || baseUrl.search || baseUrl.hash) {
  throw new Error("MCP_BASE_URL must be an origin only, such as https://your-tunnel.ngrok-free.dev");
}

const localHosts = new Set(["127.0.0.1", "localhost", "::1"]);
if (!localHosts.has(baseUrl.hostname) && baseUrl.protocol !== "https:") {
  throw new Error("MCP_BASE_URL must use https:// when it points to a public host");
}

if (!localHosts.has(baseUrl.hostname) && baseUrl.hostname.endsWith("ngrok-free.dev")) {
  console.log(`Using public OAuth base URL: ${baseUrl.origin}`);
}

const instance = createPortfolioMcpServer({
  repoRoot,
  baseUrl,
  host,
  port,
  adminPassword: process.env.MCP_ADMIN_PASSWORD,
  adminPasswordHash: process.env.MCP_ADMIN_PASSWORD_HASH,
  signingSecret: process.env.MCP_OAUTH_SECRET,
  allowedOrigins: process.env.MCP_ALLOWED_ORIGINS,
});

const started = await instance.start();
const generatedPassword = instance.oauthStore.getGeneratedStartupPassword();

console.log(`Portfolio MCP server listening on ${started.baseUrl.href}`);
console.log(`MCP endpoint: ${started.mcpUrl.href}`);
console.log(`OAuth metadata: ${new URL("/.well-known/oauth-authorization-server", started.baseUrl).href}`);
if (generatedPassword) {
  console.log("");
  console.log("No MCP_ADMIN_PASSWORD was set in .env.");
  console.log(`Generated one-time OAuth owner passphrase for this session: ${generatedPassword}`);
  console.log("Set MCP_ADMIN_PASSWORD in .env to keep a fixed passphrase across restarts.");
}

const shutdown = async () => {
  await instance.stop();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
