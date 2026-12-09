// @vitest-environment node
import { describe, expect, it } from "vitest";
import { fontFiles } from "@/server/keyCard";
import { MEMO_MS, wrapPage, wrappedCardHandler } from "@/server/wrappedCard";
import type { Wrapped } from "@/server/wrapped";
import { RICH } from "./wrappedFixture";

/** Base Wrapped's link: /w/<address> (a page with og tags), .png (the card), .json (the facts). */

const A = RICH.address;
const FONTS = fontFiles("src/server/fonts");
const get = (path: string, headers: Record<string, string> = {}) => new Request(`http://localhost${path}`, { headers });

describe("the Base Wrapped link", () => {
  it("is a page whose tags name its card, slide by slide", async () => {
    const handle = wrappedCardHandler({ wrap: async () => RICH, fonts: FONTS });
    const res = await handle(get(`/w/${A}`, { "x-forwarded-host": "quadracomputer.xyz", "x-forwarded-proto": "https" }));
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain(`<meta property="og:image" content="https://quadracomputer.xyz/w/${A}.png">`);
    expect(html).toContain(`url=https://quadracomputer.xyz/?do=wrapped&amp;a=${A}`);
    expect(await (await handle(get(`/w/${A}-3/`, { host: "h" }))).text()).toContain(`http://h/w/${A}-3.png`);
    expect(wrapPage(A, "http://x")).toContain(`http://x/w/${A}.png`);
    // the shared link: Base Wrapped's own picture, and the window opens empty
    for (const path of ["/base-wrapped-2026", "/base-wrapped-2026/"]) {
      const home = await (await handle(get(path, { host: "h" }))).text();
      expect(home).toContain('<meta property="og:image" content="http://h/og/wrapped.png">');
      expect(home).toContain('<meta property="og:url" content="http://h/base-wrapped-2026">');
      expect(home).toContain("url=http://h/?do=wrapped\"");
    }
  });

  it("is reached on Vercel: the page catch-all leaves the shared link to the function", async () => {
    // MEASURED 2026-12-04: "/w" fell to the catch-all and previewed the home page's card
    const { readFileSync } = await import("node:fs");
    const config = JSON.parse(readFileSync("vercel.json", "utf8")) as { rewrites: { source: string; destination: string }[] };
    const all = new RegExp(`^${config.rewrites.find((r) => r.destination === "/index.html")!.source}$`);
    expect(all.test("/base-wrapped-2026")).toBe(false);
    expect(all.test("/about")).toBe(true);
    expect(config.rewrites).toContainEqual({ source: "/base-wrapped-2026", destination: "/api/w/home" });
  });

  it("takes a bare address only", async () => {
    const handle = wrappedCardHandler({ wrap: async () => RICH, fonts: FONTS });
    expect((await handle(get("/w/jesse.base.eth"))).status).toBe(404);
    expect((await handle(get(`/w/${A}-11.png`))).status).toBe(404);
  });

  it("answers the facts, and draws the preview and each slide in the shape asked for", async () => {
    const handle = wrappedCardHandler({ wrap: async () => RICH, fonts: FONTS });
    const facts = await handle(get(`/w/${A}.json`));
    expect(((await facts.json()) as Wrapped).persona).toBe(RICH.persona);
    for (const path of [`/w/${A}.png`, `/w/${A}-1.png`, `/w/${A}-2.png?f=square`, `/w/${A}-10.png?f=bogus`]) {
      const res = await handle(get(path));
      expect(res.headers.get("content-type"), path).toBe("image/png");
      expect(new Uint8Array(await res.arrayBuffer()).slice(1, 4)).toEqual(new Uint8Array([80, 78, 71]));
    }
  }, 30_000);

  it("names what it waits on, and falls back to the static picture", async () => {
    const off = wrappedCardHandler({ wrap: null });
    expect((await off(get(`/w/${A}.json`))).status).toBe(503);
    expect((await off(get(`/w/${A}.png`, { host: "h" }))).headers.get("location")).toBe("http://h/og/wrapped.png");
    const broken = wrappedCardHandler({ wrap: async () => { throw new Error("node down"); } }, Date.now, new Map());
    expect(await (await broken(get(`/w/${A}.json`))).json()).toEqual({ error: "The year could not be read: node down" });
    expect((await broken(get(`/w/${A}.png`))).status).toBe(302);
    const odd = wrappedCardHandler({ wrap: () => Promise.reject("odd") }, Date.now, new Map());
    expect(await (await odd(get(`/w/${A}.json`))).json()).toEqual({ error: "The year could not be read: odd" });
  });

  it("reads a year once for its facts and every slide, until the memo runs out, and never keeps a failure", async () => {
    let now = 0;
    let reads = 0;
    let fail = true;
    const handle = wrappedCardHandler({ wrap: async () => (reads++, fail ? Promise.reject(new Error("x")) : RICH) }, () => now, new Map());
    await handle(get(`/w/${A}.json`));
    fail = false;
    await handle(get(`/w/${A}.json`));
    await handle(get(`/w/${A.toLowerCase()}.json`));
    expect(reads).toBe(2);
    now = MEMO_MS;
    await handle(get(`/w/${A}.json`));
    expect(reads).toBe(3);
  });

  it("finds its fonts in the repo by default", async () => {
    const res = await wrappedCardHandler({ wrap: async () => RICH }, Date.now, new Map())(get(`/w/${A}.png`));
    expect(res.headers.get("content-type")).toBe("image/png");
  }, 30_000);
});
