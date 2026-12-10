# Masood Abbas — Portfolio

Personal portfolio website for Masood Abbas, built as a single-page React application. It presents the hero, about, education, experience, projects, skills, social links, CV download, and a configurable contact form.

## Stack

- React 18 + TypeScript
- Vite 5
- Tailwind CSS and shadcn/ui-style components
- Framer Motion for transitions
- React Three Fiber, Drei, and Three.js for the interactive background
- Vitest and Testing Library for tests

## Quick start

Requirements: Node.js 18+ and npm.

```bash
npm install
npm run dev
```

The Vite server uses port `8080` by default. Override it with Vite options if needed.

For Vercel deployments, `vercel.json` rewrites direct visits to client-side routes such as `/admin` to `index.html`. Deploy the branch containing that file and the `/admin` route for direct links and refreshes to work.

## Common commands

```bash
npm run dev       # Start the development server
npm run build     # Create a production build
npm run build:dev # Create a development-mode build
npm run preview   # Preview the production build locally
npm run lint      # Run ESLint
npm test          # Run the Vitest suite once
npm run test:watch
npm run mcp:dev   # Start the OAuth-secured MCP server in watch mode
npm run mcp:start # Start the OAuth-secured MCP server
npm run mcp:build # Compile the MCP server TypeScript sources
```

## MCP Server (OAuth 2.1)

An OAuth 2.1-secured MCP server in `mcp-server/` lets you read, add, update, reorder, delete, and back up every section of `src/data/portfolio.ts` from any OAuth-capable MCP client. See [mcp-server/README.md](mcp-server/README.md) for setup and usage.

## Where to make changes

- Portfolio copy, links, experience, projects, skills, and contact details: `src/data/portfolio.ts`
- Page composition and contact form behavior: `src/pages/Home.tsx`
- Global design tokens and reusable CSS utilities: `src/index.css`
- Layout shell, header, and footer: `src/components/layout/`
- Reusable UI primitives: `src/components/ui/`
- Static assets and CV: `public/`

The route tree contains `/`, `/admin`, and a catch-all not-found route. The bundled portfolio content lives in `src/data/portfolio.ts`.

## Admin panel

Visit `/admin` to edit portfolio content. The panel saves edits in this browser's local storage, and the public page in the same browser reflects them immediately. Use **Settings → Export portfolio.ts**, replace `src/data/portfolio.ts` with the downloaded file, and redeploy to publish edits for every visitor. The panel also supports JSON backup and import.

The password gate is browser-local and does not provide server-side access control. The default password appears on the first-run login screen; change it in Settings. Do not store secrets in portfolio content. The inbox contains only messages saved from the same browser.

## Contact form

The form validates name, email, and message in the browser. Without a configured endpoint, it saves the message only in the visitor's browser and does not deliver it to the site owner; the email link in Contact Information remains available. To receive messages, configure a JSON POST form endpoint in Admin Settings, export `portfolio.ts`, and redeploy so visitors receive that setting. A successful submission is also copied into the sender's local browser inbox.

## Verification before a change is finished

Run the checks relevant to the change, normally:

```bash
npm run lint
npm test
npm run build
```

For visual changes, also inspect the page at mobile and desktop widths and check keyboard focus, reduced-motion behavior, external links, and the contact form loading/error states.

## Project documentation

- [AGENTS.md](AGENTS.md) — instructions for AI coding agents and contributors
- [ARCHITECTURE.md](ARCHITECTURE.md) — current system map and data flow
- [DEVELOPMENT.md](DEVELOPMENT.md) — local development and troubleshooting guide
- [CONTENT.md](CONTENT.md) — safe workflow for editing portfolio content
- [CONTRIBUTING.md](CONTRIBUTING.md) — change checklist and review expectations
