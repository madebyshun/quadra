// @vitest-environment node
import { describe, expect, it } from "vitest";
import { row, type Report } from "@/skills/types";
import { KEY_PATH } from "@/server/keyCardPath";
import { fontFiles, keyCardHandler, keyPage, keySvgMarkup } from "@/server/keyCard";

/** The self-previewing Key Check link: /k/<address> (a page with og tags) and /k/<address>.png (the card). */

const ADDR = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const report: Report = {
  title: `Key Check — ${ADDR}`,
  rows: [
    row("Key exposure", "exposed", { tone: "warn" }),
    row("Public key", "public key on chain: sent 70 tx on Base, 5975 tx on Ethereum", { tone: "warn" }),
    row("Public since", "1 Oct 2015 on Ethereum (11 years 2 months): its first transaction, block 318,528", { tone: "warn" }),
  ],
  notes: [],
  sources: [],
};
const FONTS = fontFiles("src/server/fonts");
const get = (path: string, headers: Record<string, string> = {}) => new Request(`http://localhost${path}`, { headers });

describe("the Key Check link", () => {
  it("is a page whose tags name its card, and that sends a person on to the check", async () => {
    const res = await keyCardHandler({ check: async () => report, fonts: FONTS })(get(`/k/${ADDR}`, { host: "quadracomputer.xyz", "x-forwarded-proto": "https" }));
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toContain("s-maxage=86400");
    const html = await res.text();
    expect(html).toContain(`<meta property="og:image" content="https://quadracomputer.xyz/k/${ADDR}.png">`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(html).toContain(`url=https://quadracomputer.xyz/?do=safety&amp;run-safety=keycheck%20${ADDR}`);
  });

  it("answers the path Vercel rewrites it to, and the request's own host when none is forwarded", () => {
    expect(keyPage(ADDR, "http://x")).toContain(`http://x${KEY_PATH}/${ADDR}.png`);
  });

  it("takes a bare address only", async () => {
    const handle = keyCardHandler({ check: async () => report, fonts: FONTS });
    expect((await handle(get("/k/vitalik.eth"))).status).toBe(404);
    expect((await handle(get(`/api/k/${ADDR}`))).status).toBe(200);
    expect((await keyCardHandler()(get("/k/nothing"))).status).toBe(404);
  });

  it("draws the card as a PNG with the bundled fonts", async () => {
    const res = await keyCardHandler({ check: async () => report, fonts: FONTS, now: () => 0 })(get(`/k/${ADDR}.png`));
    expect(res.headers.get("content-type")).toBe("image/png");
    const png = new Uint8Array(await res.arrayBuffer());
    expect([...png.slice(1, 4)].map((b) => String.fromCharCode(b)).join("")).toBe("PNG");
    expect(keySvgMarkup(report, "https://q.xyz", 0)).toContain("the og");
  });

  it("finds its fonts from the working folder when none are given", async () => {
    const res = await keyCardHandler({ check: async () => report })(get(`/k/${ADDR}.png`));
    expect(res.status).toBe(200);
  });

  it("a check that fails or is not a Key Check falls back to the static card", async () => {
    const thrown = await keyCardHandler({ check: async () => Promise.reject(new Error("down")), fonts: FONTS })(get(`/k/${ADDR}.png`));
    expect(thrown.status).toBe(302);
    expect(thrown.headers.get("location")).toBe("http://localhost/og/safety.png");
    const other = await keyCardHandler({ check: async () => ({ ...report, title: "Radar" }), fonts: FONTS })(get(`/k/${ADDR}.png`));
    expect(other.status).toBe(302);
  });
});
