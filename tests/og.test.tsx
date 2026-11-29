import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { injectMeta, metaFor, OG_PAGES } from "@/server/og";
import { OgCard, MACHINE, splitAt, XHeader, XPost, X_POSTS, X_POST_H, X_POST_W } from "@/features/og/OgCard";
import middleware, { config } from "../scripts/og-middleware-draft";

/**
 * Share cards per page: which card a URL gets, the tags written into index.html, a picture on disk
 * for every card, and the edge middleware that serves it.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INDEX = readFileSync(resolve(ROOT, "index.html"), "utf8");
const at = (path: string) => new URL(`https://quadra.test${path}`);

describe("which card a link gets", () => {
  it("is the window's for a ?do= link, the route's for a page, and the desktop's otherwise", () => {
    expect(metaFor(at("/?do=basket")).id).toBe("basket");
    expect(metaFor(at("/?do=stocks")).id).toBe("stocks");
    expect(metaFor(at("/?do=token&t=0x1")).id).toBe("markets");
    expect(metaFor(at("/?do=collateral")).id).toBe("research");
    expect(metaFor(at("/?do=x402")).id).toBe("agents");
    expect(metaFor(at("/about")).id).toBe("about");
    expect(metaFor(at("/docs/")).id).toBe("docs");
    expect(metaFor(at("/?do=nonsense")).id).toBe("home");
    expect(metaFor(at("/")).id).toBe("home");
    expect(metaFor(at("/?do=card&t=0x1")).id).toBe("home");
  });

  it("is lowercase plain ASCII, with no live figure in it", () => {
    for (const p of OG_PAGES) {
      for (const text of [p.path, p.title, p.description, ...p.lines]) {
        expect(text, p.id).toMatch(/^[\x20-\x7e]+$/);
        expect(text, p.id).not.toMatch(/->|=>/);
        expect(text.replace(/\$[A-Z]+/g, ""), p.id).toBe(text.replace(/\$[A-Z]+/g, "").toLowerCase());
      }
    }
    expect(new Set(OG_PAGES.map((p) => p.id)).size).toBe(OG_PAGES.length);
  });

  it("has a 1200x630 picture on disk for every card", () => {
    for (const p of OG_PAGES) {
      const file = resolve(ROOT, "public", "og", `${p.id}.png`);
      expect(existsSync(file), `public/og/${p.id}.png — run npm run build:og`).toBe(true);
      const head = readFileSync(file).subarray(16, 24);
      expect([head.readUInt32BE(0), head.readUInt32BE(4)], p.id).toEqual([1200, 630]);
    }
  });
});

describe("the tags written into index.html", () => {
  it("replaces the title and every share tag, with absolute URLs", () => {
    const url = at("/?do=basket");
    const html = injectMeta(INDEX, metaFor(url), url);
    expect(html).toContain("<title>treasury basket - quadra</title>");
    expect(html).toContain('<meta property="og:image" content="https://quadra.test/og/basket.png?v=q001" />');
    expect(html).toContain('<meta name="twitter:image" content="https://quadra.test/og/basket.png?v=q001" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain('<meta property="og:url" content="https://quadra.test/?do=basket" />');
    expect(html.match(/property="og:image"/g)).toHaveLength(1);
    expect(html).not.toContain("computer-sky-og.jpg");
  });

  it("adds a tag the page lacks, and escapes what it writes", () => {
    const html = injectMeta("<html><head><title>x</title></head></html>", { ...OG_PAGES[0]!, title: 'a "b" <c> & d' }, at("/"));
    expect(html).toContain("<title>a &quot;b&quot; &lt;c&gt; &amp; d</title>");
    expect(html).toContain('    <meta name="twitter:title" content="a &quot;b&quot; &lt;c&gt; &amp; d" />\n');
    expect(html.endsWith("  </head></html>")).toBe(true);
  });
});

describe("the card", () => {
  it("is a folio around the Q-001 artwork: the masthead, the path, the page's line and its entries", () => {
    render(<OgCard page={OG_PAGES.find((p) => p.id === "home")!} />);
    const svg = screen.getByRole("img", { name: "share card: quadra / desktop" });
    expect(svg.querySelector("image")).toHaveAttribute("href", MACHINE);
    // the desktop's line is too wide for the column, so it breaks in two
    expect([...svg.querySelectorAll("text")].map((t) => t.textContent)).toEqual(expect.arrayContaining(["your own on-chain", "computer.", "look first. sign when ready."]));
  });

  it("breaks a headline at the space nearest its middle, and leaves one with no space whole", () => {
    expect(splitAt("your own on-chain computer.")).toEqual(["your own on-chain", "computer."]);
    expect(splitAt("supercalifragilistic")).toEqual(["supercalifragilistic", ""]);
  });

  it("draws the page's path, its name big, and its three entries", () => {
    const page = OG_PAGES.find((p) => p.id === "launch")!;
    render(<OgCard page={page} />);
    const svg = screen.getByRole("img", { name: "share card: launchpad / launch a coin" });
    expect(svg).toHaveTextContent("launch a coin");
    for (const line of page.lines) expect(svg).toHaveTextContent(`- ${line}`);
  });
});

describe("the edge middleware", () => {
  it("serves index.html with the page's card, and leaves assets and the api alone", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: URL) => (asked.push(String(u)), new Response(INDEX, { status: 200 })));
    const res = await middleware(new Request("https://quadra.test/?do=weekend"));
    expect(asked).toEqual(["https://quadra.test/index.html"]);
    expect(res!.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res!.text()).toContain("https://quadra.test/og/weekend.png");
    const match = new RegExp(`^${config.matcher[0]}$`);
    expect(["/", "/about", "/docs"].every((p) => match.test(p))).toBe(true);
    expect(["/api/skills", "/og/home.png", "/brand/icon.svg", "/assets/index.js", "/index.html"].some((p) => match.test(p))).toBe(false);
  });

  it("serves the page unchanged on a POST, bare /, a missing index or a failure", async () => {
    const post = await middleware(new Request("https://quadra.test/", { method: "POST" }));
    expect(post.headers.get("x-middleware-next")).toBe("1");
    const home = await middleware(new Request("https://quadra.test/"));
    expect(home.headers.get("x-middleware-next")).toBe("1");
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const missing = await middleware(new Request("https://quadra.test/about"));
    expect(missing.headers.get("x-middleware-next")).toBe("1");
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    const failed = await middleware(new Request("https://quadra.test/?do=markets"));
    expect(failed.headers.get("x-middleware-next")).toBe("1");
  });
});

it("renders the home brand, about card, long headline, X header, and all X post graphics", () => {
  render(<OgCard page={OG_PAGES[0]!} />);
  expect(screen.getByRole("img", { name: "share card: quadra / desktop" })).toHaveTextContent("quadra");
  render(<OgCard page={{ ...OG_PAGES[0]!, id: "long", path: "x / supercalifragilisticexpialidocious" }} />);
  render(<OgCard page={OG_PAGES.find((p) => p.id === "about")!} />);
  expect(screen.getByRole("img", { name: "share card: quadra / about" })).toHaveTextContent("Research. Trade. Launch.");
  render(<XHeader artwork={MACHINE} />);
  expect(screen.getByRole("img", { name: /profile banner/ })).toHaveTextContent("supercomputer");
  for (const post of X_POSTS) {
    render(<XPost post={post} />);
    expect(screen.getByRole("img", { name: post.label })).toHaveTextContent(post.first);
    const file = resolve(ROOT, "public", "brand", "banners", "x-posts", `${post.id}.png`);
    expect(existsSync(file), `public/brand/banners/x-posts/${post.id}.png — run npm run build:og`).toBe(true);
    const head = readFileSync(file).subarray(16, 24);
    expect([head.readUInt32BE(0), head.readUInt32BE(4)], post.id).toEqual([X_POST_W, X_POST_H]);
  }
  render(<XPost post={X_POSTS.find((p) => p.id === "desktop")!} artwork={MACHINE} />);
});
