# Masood Portfolio MCP Server

An OAuth 2.1-secured Model Context Protocol (MCP) server for reading, adding, updating, reordering, deleting, and backing up everything on Masood Abbas's portfolio (`src/data/portfolio.ts`).

## Features

- **OAuth 2.1 + PKCE (`S256`)** with Dynamic Client Registration (`POST /register`), RFC 9728 Protected Resource Metadata (`/.well-known/oauth-protected-resource/mcp`), RFC 8414 Authorization Server Metadata (`/.well-known/oauth-authorization-server`), browser owner consent (`GET /authorize`), HS256 JWT access tokens, refresh token rotation, and token revocation (`POST /revoke`).
- **Streamable HTTP MCP Transport** (`POST/GET/DELETE /mcp`) with stateful session handling.
- **Full Portfolio Coverage**:
  - Singletons: `site`, `hero`, `sections`, `about` copy, `settings`
  - Collections: `projects`, `experiences`, `education`, `skillCategories`, `about.details`, `socialLinks`, `contactInfo`
  - List reordering (`reorder_list`), full document replacement (`replace_portfolio`), icon validation against `src/data/icons.tsx` (`list_available_icons`), and automatic pre-edit backups (`.mcp-data/backups/`).

## Quick Start

1. Copy `.env.example` to `.env` and set an owner passphrase:

   ```bash
   cp .env.example .env
   ```

   Edit `.env` and set `MCP_ADMIN_PASSWORD` (or omit it to use the one-time generated passphrase printed at startup).

2. Start the MCP server:

   ```bash
   npm run mcp:dev
   ```

   By default the server listens at `http://127.0.0.1:3100/mcp`.

   For a public tunnel such as ngrok, set `MCP_BASE_URL` to the HTTPS tunnel origin (for example, `https://your-name.ngrok-free.dev`, without `/mcp`) before starting the server. Restart the server after changing it. The OAuth discovery document must advertise the tunnel URL, not `127.0.0.1`.

   The server trusts one reverse-proxy hop for forwarded client IPs, which matches the local ngrok setup and keeps OAuth rate limiting accurate.

3. Run the portfolio dev server in another terminal to preview edits live via Vite HMR:

   ```bash
   npm run dev
   ```

   > Note: If you previously saved browser-local edits in `/admin`, clear them or reset in `/admin` → **Settings** so `src/data/portfolio.ts` takes effect in that browser.

## Connecting an MCP Client with OAuth

Point your OAuth-capable MCP client (Cursor, Claude, VS Code, Antigravity, or `@modelcontextprotocol/inspector`) at:

- **Server URL**: `http://127.0.0.1:3100/mcp`
- **Transport**: Streamable HTTP
- **Authentication**: OAuth 2.1 (auto-discovered via `401 WWW-Authenticate` / `/.well-known/oauth-protected-resource/mcp`)

When the browser consent screen opens, enter your `MCP_ADMIN_PASSWORD` and click **Approve Access**.

### Testing with MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Select **Streamable HTTP**, enter `http://127.0.0.1:3100/mcp`, click **Connect** (or **Open Auth Settings** → **Quick OAuth Flow**), approve in the browser, and invoke any tool.

## Available Tools

- **Read & Reference**: `get_portfolio`, `list_available_icons`, `list_backups`
- **Singletons**: `update_site_info`, `update_hero`, `update_section_headings`, `update_about_copy`, `update_settings`
- **Projects**: `add_project`, `update_project`, `delete_project`
- **Experience**: `add_experience`, `update_experience`, `delete_experience`
- **Education**: `add_education`, `update_education`, `delete_education`
- **Skills**: `add_skill_category`, `update_skill_category`, `delete_skill_category`
- **About Quick Facts**: `add_about_detail`, `update_about_detail`, `delete_about_detail`
- **Social Links**: `add_social_link`, `update_social_link`, `delete_social_link`
- **Contact Details**: `add_contact_info`, `update_contact_info`, `delete_contact_info`
- **Utilities**: `reorder_list`, `replace_portfolio`, `create_backup`, `restore_backup`

## Available Resources

- `portfolio://data` — Complete `PortfolioData` JSON
- `portfolio://icons` — Supported Lucide icon names
- `portfolio://section/{section}` — Individual section JSON
