import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PortfolioRepository } from "../portfolio/repository.js";
import { PORTFOLIO_SECTIONS, type PortfolioSectionKey } from "../portfolio/schema.js";

export function registerPortfolioResources(server: McpServer, repo: PortfolioRepository): void {
  server.registerResource(
    "portfolio-data",
    "portfolio://data",
    {
      title: "Complete Portfolio Data",
      description: "Current portfolio content from src/data/portfolio.ts",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(repo.read(), null, 2),
        },
      ],
    }),
  );

  server.registerResource(
    "portfolio-icons",
    "portfolio://icons",
    {
      title: "Available Lucide Icons",
      description: "Supported icon names from src/data/icons.tsx",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(repo.getAvailableIcons(), null, 2),
        },
      ],
    }),
  );

  server.registerResource(
    "portfolio-section",
    new ResourceTemplate("portfolio://section/{section}", {
      list: async () => ({
        resources: PORTFOLIO_SECTIONS.map((section) => ({
          uri: `portfolio://section/${section}`,
          name: `portfolio-${section}`,
          title: `Portfolio ${section}`,
          mimeType: "application/json",
        })),
      }),
    }),
    {
      title: "Portfolio Section",
      description: "Individual section of the portfolio",
      mimeType: "application/json",
    },
    async (uri, { section }) => {
      const key = String(section) as PortfolioSectionKey;
      if (!(PORTFOLIO_SECTIONS as readonly string[]).includes(key)) {
        throw new Error(`Unknown portfolio section: "${section}".`);
      }
      const data = repo.read();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(data[key], null, 2),
          },
        ],
      };
    },
  );
}
