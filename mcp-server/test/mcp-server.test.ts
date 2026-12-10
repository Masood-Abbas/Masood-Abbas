import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createPortfolioMcpServer, type PortfolioMcpServerInstance } from "../mcp/server.js";
import { parsePortfolioSource } from "../portfolio/repository.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on("error", reject);
  });
}

function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function extractRequestId(html: string): string {
  const match = html.match(/name="request_id"\s+value="([^"]+)"/);
  if (!match) throw new Error("Could not find request_id in consent HTML");
  return match[1];
}

interface TestHarness {
  tempDir: string;
  portfolioFile: string;
  baseUrl: URL;
  mcpUrl: URL;
  server: PortfolioMcpServerInstance;
}

const harnesses: TestHarness[] = [];

async function setupTestServer(adminPassword = "test-owner-passphrase"): Promise<TestHarness> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-mcp-test-"));
  const portfolioFile = path.join(tempDir, "portfolio.ts");
  fs.copyFileSync(path.join(repoRoot, "src", "data", "portfolio.ts"), portfolioFile);

  const port = await getFreePort();
  const baseUrl = new URL(`http://127.0.0.1:${port}`);
  const server = createPortfolioMcpServer({
    repoRoot,
    baseUrl,
    host: "127.0.0.1",
    port,
    dataDir: path.join(tempDir, "mcp-data"),
    portfolioFilePath: portfolioFile,
    iconsFilePath: path.join(repoRoot, "src", "data", "icons.tsx"),
    adminPassword,
    disableRateLimit: true,
  });

  const started = await server.start();
  const harness: TestHarness = {
    tempDir,
    portfolioFile,
    baseUrl: started.baseUrl,
    mcpUrl: started.mcpUrl,
    server,
  };
  harnesses.push(harness);
  return harness;
}

afterEach(async () => {
  while (harnesses.length > 0) {
    const h = harnesses.pop()!;
    await h.server.stop();
    fs.rmSync(h.tempDir, { recursive: true, force: true });
  }
});

async function runOAuthPkceFlow(
  h: TestHarness,
  options: {
    password?: string;
    scope?: string;
    redirectUri?: string;
  } = {},
) {
  const redirectUri = options.redirectUri ?? "http://127.0.0.1:49999/callback";
  const regRes = await fetch(new URL("/register", h.baseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Test MCP Client",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  expect(regRes.status).toBe(201);
  const client = (await regRes.json()) as { client_id: string };

  const pkce = createPkcePair();
  const state = crypto.randomBytes(12).toString("hex");
  const authUrl = new URL("/authorize", h.baseUrl);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", client.client_id);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("code_challenge", pkce.challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("resource", h.mcpUrl.href);
  if (options.scope) authUrl.searchParams.set("scope", options.scope);

  const authRes = await fetch(authUrl);
  expect(authRes.status).toBe(200);
  const consentHtml = await authRes.text();
  const requestId = extractRequestId(consentHtml);

  const decisionRes = await fetch(new URL("/oauth/authorize/decision", h.baseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      request_id: requestId,
      decision: "approve",
      password: options.password ?? "test-owner-passphrase",
    }),
    redirect: "manual",
  });
  expect(decisionRes.status).toBe(302);
  const location = new URL(decisionRes.headers.get("location")!);
  expect(location.searchParams.get("state")).toBe(state);
  const code = location.searchParams.get("code")!;
  expect(code).toBeTruthy();

  const tokenRes = await fetch(new URL("/token", h.baseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: client.client_id,
      code,
      code_verifier: pkce.verifier,
      redirect_uri: redirectUri,
      resource: h.mcpUrl.href,
    }),
  });
  expect(tokenRes.status).toBe(200);
  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
    token_type: string;
    scope: string;
  };
  return { client, pkce, tokens, redirectUri };
}

describe("OAuth 2.1 metadata, registration, PKCE, refresh & revocation", () => {
  it("rejects unauthenticated /mcp requests with 401 and protected resource metadata", async () => {
    const h = await setupTestServer();

    const unauth = await fetch(h.mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    expect(unauth.status).toBe(401);
    const wwwAuth = unauth.headers.get("www-authenticate") ?? "";
    expect(wwwAuth).toContain("resource_metadata=");

    const prmRes = await fetch(new URL("/.well-known/oauth-protected-resource/mcp", h.baseUrl));
    expect(prmRes.status).toBe(200);
    const prm = (await prmRes.json()) as { resource: string; authorization_servers: string[] };
    expect(prm.resource).toBe(h.mcpUrl.href);
    expect(prm.authorization_servers[0]).toBe(h.baseUrl.href);

    const asRes = await fetch(new URL("/.well-known/oauth-authorization-server", h.baseUrl));
    expect(asRes.status).toBe(200);
    const asMeta = (await asRes.json()) as {
      code_challenge_methods_supported: string[];
      registration_endpoint: string;
    };
    expect(asMeta.code_challenge_methods_supported).toContain("S256");
    expect(asMeta.registration_endpoint).toContain("/register");
  });

  it("rejects wrong passphrase and supports owner deny", async () => {
    const h = await setupTestServer("correct-passphrase");
    const redirectUri = "http://127.0.0.1:49998/cb";

    const regRes = await fetch(new URL("/register", h.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Deny Test",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
      }),
    });
    const client = (await regRes.json()) as { client_id: string };
    const pkce = createPkcePair();

    const authUrl = new URL("/authorize", h.baseUrl);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", client.client_id);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("code_challenge", pkce.challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "xyz");

    const consentHtml = await (await fetch(authUrl)).text();
    const requestId = extractRequestId(consentHtml);

    const badPass = await fetch(new URL("/oauth/authorize/decision", h.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ request_id: requestId, decision: "approve", password: "wrong" }),
    });
    expect(badPass.status).toBe(401);
    expect(await badPass.text()).toContain("Invalid owner passphrase");

    const denyRes = await fetch(new URL("/oauth/authorize/decision", h.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ request_id: requestId, decision: "deny", password: "" }),
      redirect: "manual",
    });
    expect(denyRes.status).toBe(302);
    const denyRedirect = new URL(denyRes.headers.get("location")!);
    expect(denyRedirect.searchParams.get("error")).toBe("access_denied");
    expect(denyRedirect.searchParams.get("state")).toBe("xyz");
  });

  it("rotates refresh tokens and revokes access tokens", async () => {
    const h = await setupTestServer();
    const { client, tokens } = await runOAuthPkceFlow(h);

    const refreshRes = await fetch(new URL("/token", h.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: tokens.refresh_token,
        resource: h.mcpUrl.href,
      }),
    });
    expect(refreshRes.status).toBe(200);
    const rotated = (await refreshRes.json()) as { access_token: string; refresh_token: string };
    expect(rotated.access_token).not.toBe(tokens.access_token);
    expect(rotated.refresh_token).not.toBe(tokens.refresh_token);

    // Reusing old refresh token fails.
    const reuseRes = await fetch(new URL("/token", h.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: tokens.refresh_token,
      }),
    });
    expect(reuseRes.status).toBe(400);

    // Revoking the rotated access token causes /mcp to reject it.
    const revokeRes = await fetch(new URL("/revoke", h.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: client.client_id,
        token: rotated.access_token,
      }),
    });
    expect(revokeRes.status).toBe(200);

    const mcpRes = await fetch(h.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${rotated.access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    expect(mcpRes.status).toBe(401);
  });
});

describe("Authenticated MCP portfolio CRUD operations", () => {
  async function connectClient(h: TestHarness, scope?: string) {
    const { tokens } = await runOAuthPkceFlow(h, { scope });
    const client = new Client({ name: "vitest-mcp-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(h.mcpUrl, {
      requestInit: {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
        },
      },
    });
    await client.connect(transport);
    return { client, transport };
  }

  it("reads resources and edits every portfolio section cleanly", async () => {
    const h = await setupTestServer();
    const { client, transport } = await connectClient(h);

    try {
      const tools = await client.listTools();
      expect(tools.tools.some((t) => t.name === "add_project")).toBe(true);
      expect(tools.tools.some((t) => t.name === "update_hero")).toBe(true);

      const resourceData = await client.readResource({ uri: "portfolio://data" });
      expect(resourceData.contents[0]?.text).toContain("Masood Abbas");

      // Update site & hero
      await client.callTool({
        name: "update_site_info",
        arguments: { siteTitle: "Masood Abbas | MCP Managed" },
      });
      await client.callTool({
        name: "update_hero",
        arguments: { badge: "Full-Stack & AI Engineer", techTags: ["React.js", "TypeScript", "MCP"] },
      });
      await client.callTool({
        name: "update_section_headings",
        arguments: { projects: { title: "Featured Work" } },
      });
      await client.callTool({
        name: "update_about_copy",
        arguments: { addParagraph: "Building developer tooling and MCP integrations." },
      });
      await client.callTool({
        name: "update_settings",
        arguments: { formEndpoint: "https://formspree.io/f/test123" },
      });

      // CRUD project
      const addProjRes = await client.callTool({
        name: "add_project",
        arguments: {
          title: "Portfolio MCP Server",
          category: "Developer Tooling",
          description: "OAuth 2.1 MCP server managing portfolio content.",
          features: ["OAuth 2.1 + PKCE", "Atomic file writes"],
          technologies: ["TypeScript", "MCP SDK", "Express"],
          github: "https://github.com/Masood-Abbas/Masood-CV",
        },
      });
      expect(addProjRes.isError).not.toBe(true);

      await client.callTool({
        name: "update_project",
        arguments: {
          matchTitle: "Portfolio MCP Server",
          description: "Updated OAuth 2.1 MCP server description.",
        },
      });

      // CRUD experience, education, skills, about detail, social, contact
      await client.callTool({
        name: "add_experience",
        arguments: {
          title: "Senior Full-Stack Developer",
          company: "Example Labs",
          period: "2026 - Present",
          responsibilities: ["Designed MCP servers"],
        },
      });
      await client.callTool({
        name: "add_education",
        arguments: {
          degree: "MS Computer Science",
          institution: "PUCIT",
          period: "2026",
        },
      });
      await client.callTool({
        name: "update_skill_category",
        arguments: { matchTitle: "Backend", addSkills: ["MCP", "OAuth 2.1"] },
      });
      await client.callTool({
        name: "add_about_detail",
        arguments: { icon: "Rocket", label: "Focus", value: "Full-Stack & AI" },
      });
      await client.callTool({
        name: "add_social_link",
        arguments: { icon: "Globe", label: "Website", href: "https://masood.dev" },
      });
      await client.callTool({
        name: "add_contact_info",
        arguments: { icon: "Clock", label: "Timezone", value: "PKT (UTC+5)", href: "" },
      });

      // Reorder projects
      await client.callTool({
        name: "reorder_list",
        arguments: { list: "projects", fromIndex: 2, toIndex: 0 },
      });

      // Invalid icon returns tool error without corrupting file
      const badIcon = await client.callTool({
        name: "add_social_link",
        arguments: { icon: "NotARealIcon", label: "Broken", href: "https://example.com" },
      });
      expect(badIcon.isError).toBe(true);

      // Verify persisted portfolio.ts
      const fileSource = fs.readFileSync(h.portfolioFile, "utf8");
      expect(fileSource).toContain("export const {");
      const parsed = parsePortfolioSource(fileSource);
      expect(parsed.site.siteTitle).toBe("Masood Abbas | MCP Managed");
      expect(parsed.hero.badge).toBe("Full-Stack & AI Engineer");
      expect(parsed.sections.projects.title).toBe("Featured Work");
      expect(parsed.projects[0].title).toBe("Portfolio MCP Server");
      expect(parsed.projects[0].description).toBe("Updated OAuth 2.1 MCP server description.");
      expect(parsed.experiences[0].title).toBe("Senior Full-Stack Developer");
      expect(parsed.education[0].degree).toBe("MS Computer Science");
      expect(parsed.skillCategories.find((c) => c.title === "Backend")?.skills).toContain("MCP");
      expect(parsed.settings.formEndpoint).toBe("https://formspree.io/f/test123");

      // Test backup listing and restore
      const backupsRes = await client.callTool({ name: "list_backups", arguments: {} });
      const backupsPayload = JSON.parse((backupsRes.content[0] as { text: string }).text) as {
        backups: { id: string }[];
      };
      expect(backupsPayload.backups.length).toBeGreaterThan(0);

      const oldest = backupsPayload.backups[backupsPayload.backups.length - 1];
      await client.callTool({ name: "restore_backup", arguments: { backupId: oldest.id } });
      const restored = parsePortfolioSource(fs.readFileSync(h.portfolioFile, "utf8"));
      expect(restored.projects.some((p) => p.title === "Portfolio MCP Server")).toBe(false);
    } finally {
      await transport.close();
      await client.close();
    }
  });

  it("enforces portfolio:read vs portfolio:write OAuth scopes", async () => {
    const h = await setupTestServer();
    const { client, transport } = await connectClient(h, "portfolio:read");

    try {
      const readRes = await client.callTool({ name: "get_portfolio", arguments: { section: "hero" } });
      expect(readRes.isError).not.toBe(true);

      const writeRes = await client.callTool({ name: "update_hero", arguments: { badge: "Unauthorized" } });
      expect(writeRes.isError).toBe(true);
      expect((writeRes.content[0] as { text: string }).text).toContain("portfolio:write");
    } finally {
      await transport.close();
      await client.close();
    }
  });
});
