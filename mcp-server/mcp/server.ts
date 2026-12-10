import { randomUUID } from "node:crypto";
import type { Server as HttpServer } from "node:http";
import path from "node:path";
import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import {
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthRouter,
} from "@modelcontextprotocol/sdk/server/auth/router.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { PortfolioOAuthProvider } from "../auth/oauth-provider.js";
import { OAuthStateStore, SUPPORTED_SCOPES } from "../auth/oauth-store.js";
import { PortfolioRepository } from "../portfolio/repository.js";
import { registerPortfolioResources } from "./resources.js";
import { registerPortfolioTools } from "./tools.js";

export interface PortfolioMcpServerConfig {
  repoRoot: string;
  baseUrl: URL;
  host?: string;
  port?: number;
  dataDir?: string;
  portfolioFilePath?: string;
  iconsFilePath?: string;
  adminPassword?: string;
  adminPasswordHash?: string;
  signingSecret?: string;
  allowedOrigins?: string;
  disableRateLimit?: boolean;
}

export interface PortfolioMcpServerInstance {
  app: Express;
  repo: PortfolioRepository;
  oauthStore: OAuthStateStore;
  oauthProvider: PortfolioOAuthProvider;
  start: () => Promise<{ port: number; baseUrl: URL; mcpUrl: URL }>;
  stop: () => Promise<void>;
}

function createMcpProtocolServer(repo: PortfolioRepository): McpServer {
  const server = new McpServer(
    {
      name: "portfolio-mcp",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
        resources: { listChanged: false },
      },
    },
  );

  registerPortfolioTools(server, repo);
  registerPortfolioResources(server, repo);
  return server;
}

function parseCorsOrigins(raw: string | undefined): cors.CorsOptions["origin"] {
  if (!raw || raw.trim() === "*") return true;
  const origins = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return origins.length > 0 ? origins : true;
}

export function createPortfolioMcpServer(config: PortfolioMcpServerConfig): PortfolioMcpServerInstance {
  const dataDir = config.dataDir ?? path.resolve(config.repoRoot, ".mcp-data");
  const baseUrl = new URL(config.baseUrl.href.replace(/\/$/, ""));
  const mcpEndpointUrl = new URL("/mcp", baseUrl);

  const repo = new PortfolioRepository({
    repoRoot: config.repoRoot,
    portfolioFilePath: config.portfolioFilePath,
    iconsFilePath: config.iconsFilePath,
    backupsDir: path.join(dataDir, "backups"),
  });

  const oauthStore = new OAuthStateStore({
    stateFilePath: path.join(dataDir, "oauth-state.json"),
    resourceServerUrl: mcpEndpointUrl,
    signingSecret: config.signingSecret,
    adminPassword: config.adminPassword,
    adminPasswordHash: config.adminPasswordHash,
  });

  const oauthProvider = new PortfolioOAuthProvider(oauthStore, mcpEndpointUrl);

  const app = express();
  app.disable("x-powered-by");
  // The MCP server is commonly exposed through one reverse proxy (ngrok).
  // Trust that single hop so express-rate-limit can use the forwarded client IP
  // without trusting arbitrary user-supplied proxy chains.
  app.set("trust proxy", 1);
  app.use(
    cors({
      origin: parseCorsOrigins(config.allowedOrigins),
      exposedHeaders: ["Mcp-Session-Id"],
      allowedHeaders: ["Content-Type", "Authorization", "Mcp-Session-Id", "Last-Event-ID"],
    }),
  );

  const rateLimitConfig = config.disableRateLimit ? { rateLimit: false as const } : undefined;
  app.use(
    mcpAuthRouter({
      provider: oauthProvider,
      issuerUrl: baseUrl,
      baseUrl,
      resourceServerUrl: mcpEndpointUrl,
      resourceName: "Masood Abbas Portfolio MCP",
      scopesSupported: [...SUPPORTED_SCOPES],
      authorizationOptions: rateLimitConfig,
      clientRegistrationOptions: rateLimitConfig,
      tokenOptions: rateLimitConfig,
      revocationOptions: rateLimitConfig,
    }),
  );

  app.post(
    "/oauth/authorize/decision",
    express.urlencoded({ extended: false }),
    oauthProvider.handleConsentDecision,
  );

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      service: "masood-portfolio-mcp",
      mcpEndpoint: mcpEndpointUrl.href,
      oauthProtectedResourceMetadata: getOAuthProtectedResourceMetadataUrl(mcpEndpointUrl),
    });
  });

  app.get("/api/portfolio", (_req, res) => {
    try {
      res.json(repo.read());
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : "Failed to read portfolio" });
    }
  });

  const bearerAuth = requireBearerAuth({
    verifier: oauthProvider,
    requiredScopes: [],
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpEndpointUrl),
    expectedResource: mcpEndpointUrl,
  });

  const sessions = new Map<string, { server: McpServer; transport: StreamableHTTPServerTransport }>();

  app.post("/mcp", bearerAuth, express.json({ limit: "2mb" }), async (req: Request, res: Response) => {
    const sessionIdHeader = req.headers["mcp-session-id"];
    const sessionId = typeof sessionIdHeader === "string" ? sessionIdHeader : undefined;

    try {
      if (sessionId) {
        const existing = sessions.get(sessionId);
        if (!existing) {
          res.status(404).json({
            jsonrpc: "2.0",
            error: { code: -32001, message: "Session not found" },
            id: null,
          });
          return;
        }
        await existing.transport.handleRequest(req, res, req.body);
        return;
      }

      if (!isInitializeRequest(req.body)) {
        res.status(400).json({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Bad Request: No valid Mcp-Session-Id provided" },
          id: null,
        });
        return;
      }

      const mcpServer = createMcpProtocolServer(repo);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (initializedId) => {
          sessions.set(initializedId, { server: mcpServer, transport });
        },
      });

      transport.onclose = () => {
        if (transport.sessionId) {
          sessions.delete(transport.sessionId);
        }
        void mcpServer.close();
      };

      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : "Internal server error",
          },
          id: null,
        });
      }
    }
  });

  const handleSessionStreamOrClose = async (req: Request, res: Response) => {
    const sessionIdHeader = req.headers["mcp-session-id"];
    const sessionId = typeof sessionIdHeader === "string" ? sessionIdHeader : undefined;
    if (!sessionId) {
      res.status(400).json({ error: "Missing Mcp-Session-Id header" });
      return;
    }
    const existing = sessions.get(sessionId);
    if (!existing) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    await existing.transport.handleRequest(req, res);
  };

  app.get("/mcp", bearerAuth, handleSessionStreamOrClose);
  app.delete("/mcp", bearerAuth, handleSessionStreamOrClose);

  let httpServer: HttpServer | null = null;

  const start = () =>
    new Promise<{ port: number; baseUrl: URL; mcpUrl: URL }>((resolve, reject) => {
      const host = config.host ?? "127.0.0.1";
      const port = config.port ?? 3100;
      const server = app.listen(port, host, () => {
        httpServer = server;
        const addr = server.address();
        const actualPort = typeof addr === "object" && addr ? addr.port : port;
        const actualBase = new URL(baseUrl.href);
        if (port === 0) actualBase.port = String(actualPort);
        resolve({
          port: actualPort,
          baseUrl: actualBase,
          mcpUrl: new URL("/mcp", actualBase),
        });
      });
      server.on("error", reject);
    });

  const stop = async () => {
    for (const [id, entry] of sessions.entries()) {
      sessions.delete(id);
      await entry.transport.close();
      await entry.server.close();
    }
    if (httpServer) {
      await new Promise<void>((resolve, reject) => {
        httpServer!.close((err) => (err ? reject(err) : resolve()));
      });
      httpServer = null;
    }
  };

  return { app, repo, oauthStore, oauthProvider, start, stop };
}
