import { describe, expect, it, vi } from "vitest";
import { encodeAbiParameters } from "viem";
import {
  contractLogoOf,
  decodeAbiString,
  decodeDataImage,
  imageOf,
  isPublicImageUrl,
  logoHandler,
  LOGO_PATH,
  MAX_LOGO_BYTES,
  metadataImageOf,
} from "@/server/logo";

/** A token's logo, read from this origin for share cards: DexScreener first, then on-chain `contractURI()`. */
const TOKEN = "0x6F18277E5566090Ad8Ab35e401ce9155739BFb07";
const IMG = "https://cdn.dexscreener.com/cms/images/cjuJIwCpXI4T__g0?width=800&height=800&quality=95&format=auto";
const ask = (path = `/${TOKEN}`, init: RequestInit = { headers: { "x-quadra": "1" } }) => new Request(`http://localhost${LOGO_PATH}${path}`, init);
const pairs = (url: unknown = IMG) => new Response(JSON.stringify({ pairs: [{ info: {} }, { info: { imageUrl: url } }] }), { status: 200 });
const png = (bytes = 3, type = "image/png") => new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": type } });
const rpcHex = (value: string) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: value }), { status: 200 });
const rpcUri = (uri: string) => rpcHex(encodeAbiParameters([{ type: "string" }], [uri]));
const metaUri = (meta: unknown) => `data:application/json;base64,${Buffer.from(JSON.stringify(meta)).toString("base64")}`;
const SVG_DATA = `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`;

describe("the logo route", () => {
  it("names DexScreener's CDN image at 256 px, and nothing from anywhere else", () => {
    expect(imageOf({ pairs: [{ info: { imageUrl: IMG } }] })).toBe("https://cdn.dexscreener.com/cms/images/cjuJIwCpXI4T__g0?width=256&height=256&format=png");
    expect(imageOf({ pairs: [{ info: { imageUrl: "https://evil.example/x.png" } }, null, 3] })).toBeNull();
    expect(imageOf({})).toBeNull();
    expect(imageOf(null)).toBeNull();
  });

  it("decodes on-chain ABI strings, ERC-7572 metadata, inline data images, and public image URLs", () => {
    const encoded = encodeAbiParameters([{ type: "string" }], ["hello"]);
    expect(decodeAbiString(encoded)).toBe("hello");
    expect(decodeAbiString("0x")).toBeNull();
    expect(decodeAbiString("not-hex")).toBeNull();
    // offset past end of buffer
    expect(decodeAbiString(`0x${"ff".repeat(64)}`)).toBeNull();
    // zero length string
    expect(decodeAbiString(encodeAbiParameters([{ type: "string" }], [""]))).toBeNull();
    // declared length exceeds payload
    expect(decodeAbiString(`0x${"00".repeat(31)}20${"00".repeat(30)}0100${"00".repeat(32)}`)).toBeNull();

    expect(metadataImageOf(metaUri({ image: SVG_DATA }))).toBe(SVG_DATA);
    expect(metadataImageOf(metaUri({ image: "   " }))).toBeNull();
    expect(metadataImageOf(metaUri(null))).toBeNull();
    expect(metadataImageOf("https://example.com/meta.json")).toBeNull();
    expect(metadataImageOf("data:application/json;base64,!!!not-json!!!")).toBeNull();

    const decoded = decodeDataImage(SVG_DATA);
    expect(decoded?.type).toBe("image/svg+xml");
    expect(new TextDecoder().decode(decoded!.bytes)).toBe("<svg/>");
    expect(decodeDataImage("https://example.com/a.png")).toBeNull();
    expect(decodeDataImage("data:image/png;base64,")).toBeNull();
    expect(decodeDataImage(`data:image/png;base64,${Buffer.alloc(MAX_LOGO_BYTES + 1).toString("base64")}`)).toBeNull();
    expect(decodeDataImage("data:image/png;base64,a")).toBeNull();

    expect(isPublicImageUrl("https://quadracomputer.xyz/brand/icon.png")).toBe(true);
    expect(isPublicImageUrl("http://quadracomputer.xyz/brand/icon.png")).toBe(false);
    expect(isPublicImageUrl("https://user:pass@quadracomputer.xyz/a.png")).toBe(false);
    expect(isPublicImageUrl("https://quadracomputer.xyz:8443/a.png")).toBe(false);
    expect(isPublicImageUrl("https://localhost/a.png")).toBe(false);
    expect(isPublicImageUrl("https://127.0.0.1/a.png")).toBe(false);
    expect(isPublicImageUrl("https://[::1]/a.png")).toBe(false);
    expect(isPublicImageUrl("https://box.local/a.png")).toBe(false);
    expect(isPublicImageUrl("https://box.internal/a.png")).toBe(false);
    expect(isPublicImageUrl("https://a.localhost/a.png")).toBe(false);
    expect(isPublicImageUrl("not a url")).toBe(false);
  });

  it("answers DexScreener's picture bytes, cached for a day", async () => {
    const f = vi.fn().mockResolvedValueOnce(pairs()).mockResolvedValueOnce(png());
    const r = await logoHandler(f)(ask());
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("cache-control")).toBe("max-age=86400");
    expect((await r.arrayBuffer()).byteLength).toBe(3);
    expect(f.mock.calls[0]![0]).toBe(`https://api.dexscreener.com/latest/dex/tokens/${TOKEN}`);
  });

  it("falls back to on-chain contractURI() inline SVG and public https images when DexScreener has no logo", async () => {
    const inline = vi.fn().mockResolvedValueOnce(pairs(null)).mockResolvedValueOnce(rpcUri(metaUri({ image: SVG_DATA })));
    const r1 = await logoHandler(inline, "https://rpc.example")(ask());
    expect(r1.status).toBe(200);
    expect(r1.headers.get("content-type")).toBe("image/svg+xml");
    expect(await r1.text()).toBe("<svg/>");
    expect(inline.mock.calls[1]![0]).toBe("https://rpc.example");

    const remote = vi
      .fn()
      .mockResolvedValueOnce(pairs(null))
      .mockResolvedValueOnce(rpcUri(metaUri({ image: "https://quadracomputer.xyz/brand/icon.png" })))
      .mockResolvedValueOnce(png(4));
    const r2 = await logoHandler(remote)(ask());
    expect(r2.status).toBe(200);
    expect((await r2.arrayBuffer()).byteLength).toBe(4);

    // contractLogoOf rejects non-ok RPC, non-string result, missing/private image, or thrown fetch
    expect(await contractLogoOf(TOKEN, vi.fn().mockResolvedValue(new Response("", { status: 500 })), "https://rpc.example")).toBeNull();
    expect(await contractLogoOf(TOKEN, vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 })), "https://rpc.example")).toBeNull();
    expect(await contractLogoOf(TOKEN, vi.fn().mockResolvedValue(rpcUri(metaUri({ name: "NoImg" }))), "https://rpc.example")).toBeNull();
    expect(await contractLogoOf(TOKEN, vi.fn().mockResolvedValue(rpcUri(metaUri({ image: "https://127.0.0.1/x.png" }))), "https://rpc.example")).toBeNull();
    expect(await contractLogoOf(TOKEN, vi.fn().mockRejectedValue(new Error("rpc down")), "https://rpc.example")).toBeNull();
  });

  it("refuses anything but a GET for one address with the header, and says why it has no picture", async () => {
    const f = vi.fn();
    expect((await logoHandler(f)(ask(`/${TOKEN}`, {}))).status).toBe(403);
    expect((await logoHandler(f)(ask(`/${TOKEN}`, { method: "POST", headers: { "x-quadra": "1" } }))).status).toBe(405);
    expect((await logoHandler(f)(ask("/../../etc"))).status).toBe(404);
    expect(f).not.toHaveBeenCalled();

    const noRpc = rpcHex("0x");
    expect((await logoHandler(vi.fn().mockResolvedValueOnce(pairs(null)).mockResolvedValueOnce(noRpc))(ask())).status).toBe(404);
    expect((await logoHandler(vi.fn().mockResolvedValueOnce(new Response("", { status: 429 })).mockResolvedValueOnce(noRpc))(ask())).status).toBe(404);
    expect((await logoHandler(vi.fn().mockResolvedValueOnce(pairs()).mockResolvedValueOnce(png(3, "text/html")).mockResolvedValueOnce(noRpc))(ask())).status).toBe(502);
    expect((await logoHandler(vi.fn().mockResolvedValueOnce(pairs()).mockResolvedValueOnce(new Response(new Uint8Array(3), { status: 200 })).mockResolvedValueOnce(noRpc))(ask())).status).toBe(502);
    expect((await logoHandler(vi.fn().mockResolvedValueOnce(pairs()).mockResolvedValueOnce(png(0)).mockResolvedValueOnce(noRpc))(ask())).status).toBe(502);
    expect((await logoHandler(vi.fn().mockResolvedValueOnce(pairs()).mockResolvedValueOnce(png(MAX_LOGO_BYTES + 1)).mockResolvedValueOnce(noRpc))(ask())).status).toBe(502);
    expect((await logoHandler(vi.fn().mockRejectedValue(new Error("down")))(ask())).status).toBe(502);
  });
});
