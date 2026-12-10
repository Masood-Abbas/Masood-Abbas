export interface ConsentPageModel {
  requestId: string;
  clientName: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  errorMessage?: string;
}

const SCOPE_DESCRIPTIONS: Record<string, string> = {
  "portfolio:read": "Read your portfolio data, sections, icons, and backups",
  "portfolio:write": "Add, update, reorder, delete, and restore portfolio content",
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderConsentPage(model: ConsentPageModel): string {
  const scopeItems = model.scopes.length
    ? model.scopes
        .map((scope) => {
          const desc = SCOPE_DESCRIPTIONS[scope] ?? "Access portfolio MCP resources";
          return `<li><code>${escapeHtml(scope)}</code><span>${escapeHtml(desc)}</span></li>`;
        })
        .join("")
    : `<li><code>portfolio:read</code><span>${escapeHtml(SCOPE_DESCRIPTIONS["portfolio:read"])}</span></li>`;

  const errorBanner = model.errorMessage
    ? `<div class="error" role="alert">${escapeHtml(model.errorMessage)}</div>`
    : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Authorize Portfolio MCP Access</title>
    <style>
      :root {
        color-scheme: dark;
        --bg: #09090b;
        --card: #111216;
        --border: #27272a;
        --text: #f4f4f5;
        --muted: #a1a1aa;
        --accent: #38bdf8;
        --accent-hover: #0ea5e9;
        --danger: #ef4444;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        background: radial-gradient(circle at top, rgba(56, 189, 248, 0.12), transparent 50%), var(--bg);
        color: var(--text);
      }
      .card {
        width: 100%;
        max-width: 460px;
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 16px;
        padding: 28px;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
      }
      .badge {
        display: inline-block;
        padding: 4px 10px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 600;
        color: var(--accent);
        background: rgba(56, 189, 248, 0.12);
        border: 1px solid rgba(56, 189, 248, 0.28);
        margin-bottom: 14px;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 22px;
        line-height: 1.3;
      }
      p.subtitle {
        margin: 0 0 20px;
        color: var(--muted);
        font-size: 14px;
        line-height: 1.5;
      }
      .meta {
        background: rgba(255, 255, 255, 0.02);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 14px;
        margin-bottom: 18px;
        font-size: 13px;
      }
      .meta-row {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 8px;
      }
      .meta-row:last-child { margin-bottom: 0; }
      .meta-label { color: var(--muted); flex-shrink: 0; }
      .meta-value {
        text-align: right;
        word-break: break-all;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 12px;
      }
      h2 {
        font-size: 13px;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--muted);
        margin: 0 0 10px;
      }
      ul.scopes {
        list-style: none;
        padding: 0;
        margin: 0 0 20px;
        display: grid;
        gap: 8px;
      }
      ul.scopes li {
        border: 1px solid var(--border);
        border-radius: 10px;
        padding: 10px 12px;
        display: grid;
        gap: 4px;
        font-size: 13px;
      }
      ul.scopes code {
        color: var(--accent);
        font-size: 12px;
      }
      ul.scopes span { color: var(--muted); }
      label {
        display: block;
        font-size: 13px;
        font-weight: 500;
        margin-bottom: 6px;
      }
      input[type="password"] {
        width: 100%;
        padding: 11px 12px;
        border-radius: 10px;
        border: 1px solid var(--border);
        background: #09090b;
        color: var(--text);
        font-size: 14px;
        margin-bottom: 16px;
      }
      input[type="password"]:focus {
        outline: 2px solid var(--accent);
        outline-offset: 1px;
      }
      .error {
        margin-bottom: 16px;
        padding: 10px 12px;
        border-radius: 10px;
        background: rgba(239, 68, 68, 0.14);
        border: 1px solid rgba(239, 68, 68, 0.4);
        color: #fecaca;
        font-size: 13px;
      }
      .actions {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
      }
      button {
        cursor: pointer;
        border-radius: 10px;
        padding: 11px 14px;
        font-size: 14px;
        font-weight: 600;
        border: 1px solid transparent;
      }
      button.deny {
        background: transparent;
        border-color: var(--border);
        color: var(--text);
      }
      button.deny:hover { background: rgba(255, 255, 255, 0.05); }
      button.approve {
        background: var(--accent);
        color: #09090b;
      }
      button.approve:hover { background: var(--accent-hover); }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="badge">OAuth 2.1 + PKCE</div>
      <h1>Authorize MCP Client</h1>
      <p class="subtitle">
        <strong>${escapeHtml(model.clientName)}</strong> is requesting access to manage Masood Abbas&apos;s portfolio.
      </p>

      <div class="meta">
        <div class="meta-row">
          <span class="meta-label">Client ID</span>
          <span class="meta-value">${escapeHtml(model.clientId)}</span>
        </div>
        <div class="meta-row">
          <span class="meta-label">Redirect URI</span>
          <span class="meta-value">${escapeHtml(model.redirectUri)}</span>
        </div>
      </div>

      <h2>Requested Permissions</h2>
      <ul class="scopes">${scopeItems}</ul>

      ${errorBanner}

      <form method="POST" action="/oauth/authorize/decision">
        <input type="hidden" name="request_id" value="${escapeHtml(model.requestId)}" />
        <label for="password">Owner Passphrase</label>
        <input
          id="password"
          name="password"
          type="password"
          autocomplete="current-password"
          placeholder="Enter MCP_ADMIN_PASSWORD"
          autofocus
        />
        <div class="actions">
          <button type="submit" name="decision" value="deny" class="deny" formnovalidate>Deny</button>
          <button type="submit" name="decision" value="approve" class="approve">Approve Access</button>
        </div>
      </form>
    </main>
  </body>
</html>`;
}
