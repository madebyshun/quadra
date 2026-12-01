import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { SiteFooter, SiteHeader } from "@/pages/SiteChrome";

describe("the standalone pages' header and footer", () => {
  it("points the logo at the launchpad unless told otherwise", () => {
    const { container, rerender } = render(<MemoryRouter><SiteHeader current="about" navLabel="Site" launchpadTo="/launchpad/coins" /></MemoryRouter>);
    expect(container.querySelector(".about__brand")).toHaveAttribute("href", "/launchpad/coins");
    rerender(<MemoryRouter><SiteHeader current="about" navLabel="Site" brandTo="/about" /></MemoryRouter>);
    expect(container.querySelector(".about__brand")).toHaveAttribute("href", "/about");
  });

  it("offers a way back to the top only when the page names one", () => {
    const { rerender } = render(<MemoryRouter><SiteFooter navLabel="Footer" /></MemoryRouter>);
    expect(screen.queryByText(/Back to top/)).toBeNull();
    rerender(<MemoryRouter><SiteFooter navLabel="Footer" topId="top" /></MemoryRouter>);
    expect(screen.getByText(/Back to top/)).toHaveAttribute("href", "#top");
  });
});
