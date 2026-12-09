# Development guide

## Setup

```bash
npm install
npm run dev
```

No environment variables are required for the browser-local portfolio. Configure a form endpoint in Admin Settings and publish the exported portfolio data if contact messages should be delivered.

## Validation

Use the smallest relevant check while iterating, then run the full set before handoff:

```bash
npm run lint
npm test
npm run build
```

Vitest uses a jsdom environment and `src/test/setup.ts`. Tests are discovered under `src/**/*.{test,spec}.{ts,tsx}`.

## Contact form

The form saves messages in the visitor's browser when no endpoint is configured. With an endpoint, it sends a JSON POST and keeps a local copy after a successful response. An admin setting is local to that browser until the updated `portfolio.ts` is exported and redeployed.

## Visual checks

For UI work, check:

- narrow mobile and wide desktop layouts;
- keyboard navigation and visible focus;
- `prefers-reduced-motion` expectations;
- slow/loading and error states for the contact form;
- CV download and external social/project links;
- page behavior when WebGL is unavailable or slow.

## Troubleshooting

- If aliases fail, confirm Vite and Vitest both map `@` to `src`.
- If a configured contact form fails, check the endpoint URL, its CORS rules, and the response status.
- If the 3D background causes issues, temporarily inspect the page with the lazy background disabled; core page content should remain usable.
- If a build fails after a dependency update, remove only the relevant install artifacts and reinstall using the lockfile-compatible package manager; do not delete user data or reset unrelated changes.
