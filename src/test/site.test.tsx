import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "@/App";
import { loadPortfolio, savePortfolio } from "@/data/store";

// The WebGL background cannot render in jsdom; the page content is what matters here.
vi.mock("@/components/3d/Interactive3DBackground", () => ({
  default: () => null,
}));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.pushState({}, "", "/");
});

describe("public site", () => {
  it("renders the default portfolio content", async () => {
    render(<App />);

    expect(await screen.findByText("Masood Abbas")).toBeInTheDocument();
    expect(screen.getByText(/MERN Stack Developer/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /About Me/i })).toBeInTheDocument();
    expect(screen.getByText("E-commerce Website")).toBeInTheDocument();
    expect(screen.getByText("Social Media App")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Frontend" })).toBeInTheDocument();
  });

  it("reflects saved admin edits immediately", async () => {
    const data = loadPortfolio();
    data.hero.name = "Edited Hero Name";
    data.sections.about.title = "Edited About Heading";
    data.hero.techTags = ["OnlyThisTag"];
    data.projects = [];
    data.experiences = [];
    savePortfolio(data);

    render(<App />);

    expect(await screen.findByText("Edited Hero Name")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Edited About Heading" })).toBeInTheDocument();
    expect(screen.getByText("OnlyThisTag")).toBeInTheDocument();

    // Sections with no items are hidden entirely.
    expect(screen.queryByRole("heading", { name: /^Projects$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^Experience$/i })).not.toBeInTheDocument();
  });

  it("keeps the admin panel out of the public page", () => {
    render(<App />);
    expect(screen.queryByText(/Admin access/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Welcome back/i)).not.toBeInTheDocument();
  });

  it("saves contact messages locally when no form endpoint is configured", async () => {
    render(<App />);

    fireEvent.change(screen.getByLabelText("Your Name"), { target: { value: "Visitor" } });
    fireEvent.change(screen.getByLabelText("Your Email"), { target: { value: "visitor@example.com" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hello Masood" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Message Locally" }));

    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem("portfolio-messages-v1") ?? "[]")).toHaveLength(1);
    });
  });

  it("posts contact messages to a configured form endpoint", async () => {
    const data = loadPortfolio();
    data.settings.formEndpoint = "https://form.example/submit";
    savePortfolio(data);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 200 }));
    try {
      render(<App />);
      fireEvent.change(screen.getByLabelText("Your Name"), { target: { value: "Visitor" } });
      fireEvent.change(screen.getByLabelText("Your Email"), { target: { value: "visitor@example.com" } });
      fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hello Masood" } });
      fireEvent.click(screen.getByRole("button", { name: "Send Message" }));

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith("https://form.example/submit", expect.objectContaining({
          method: "POST",
        }));
        expect(JSON.parse(localStorage.getItem("portfolio-messages-v1") ?? "[]")).toHaveLength(1);
      });
    } finally {
      fetchMock.mockRestore();
    }
  });
});
