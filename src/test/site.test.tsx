import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "@/App";
import { loadPortfolio, savePortfolio } from "@/data/store";
import { supabase } from "@/integrations/supabase/client";

// The WebGL background cannot render in jsdom; the page content is what matters here.
vi.mock("@/components/3d/Interactive3DBackground", () => ({
  default: () => null,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: vi.fn() } },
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

  it("sends contact messages to Supabase and records a local inbox copy", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({ data: { success: true }, error: null });
    render(<App />);

    fireEvent.change(screen.getByLabelText("Your Name"), { target: { value: "Visitor" } });
    fireEvent.change(screen.getByLabelText("Your Email"), { target: { value: "visitor@example.com" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hello Masood" } });
    fireEvent.click(screen.getByRole("button", { name: "Send Message" }));

    await waitFor(() => {
      expect(supabase.functions.invoke).toHaveBeenCalledWith("submit-contact", {
        body: { name: "Visitor", email: "visitor@example.com", message: "Hello Masood" },
      });
      expect(JSON.parse(localStorage.getItem("portfolio-messages-v1") ?? "[]")).toHaveLength(1);
    });
  });
});
