# Architecture

## Runtime shape

```text
Browser
  └─ Vite React app
      ├─ App.tsx (providers + routes)
      ├─ Home.tsx (single-page sections + contact form)
      ├─ portfolio.ts (static display data)
      ├─ layout components (header, footer, navigation)
      ├─ shadcn/ui-style primitives
      └─ lazy Three.js background

Contact form
  ├─ configured JSON POST endpoint (when set)
  └─ browser-local message copy
```

## Application entry points

- `src/main.tsx` mounts the React application.
- `src/App.tsx` creates the React Query and UI providers and defines routes.
- `src/pages/Home.tsx` owns the current public page composition.
- `src/pages/Admin.tsx` serves the browser-local admin panel at `/admin`.
- `src/pages/NotFound.tsx` handles all unknown paths.

## Data ownership

The bundled portfolio content lives in `src/data/portfolio.ts`. `PortfolioProvider` loads browser-local edits over those defaults, so the public page and admin panel in the same browser share content. Publishing edits for every visitor requires exporting the updated source file and redeploying.

The contact form posts to an admin-configured endpoint when present. Without one, messages are saved only in the visitor's browser and are not delivered. The admin panel's password gate and content storage run in the browser; its inbox contains only messages saved from that browser.

## Styling and interaction

- Tailwind utility classes provide most component styling.
- CSS variables and reusable classes live in `src/index.css`.
- Motion effects use Framer Motion.
- `Interactive3DBackground` is lazy-loaded and rendered behind content with `pointer-events-none`.

When changing layout, preserve the section IDs used by the header navigation: `home`, `about`, `experience`, `projects`, `skills`, and `contact`.
