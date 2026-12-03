import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { EMPTY, RICH } from "./wrappedFixture";

const session = vi.hoisted(() => ({ wallet: null as null | { kind: string; account?: string } }));
vi.mock("@/ui/WalletProvider", () => ({ useWalletSession: () => ({ wallet: session.wallet }) }));
vi.mock("@/skills/target", () => ({
  resolveTarget: async (t: string) => {
    if (t === "nobody.base.eth") throw new Error("nobody.base.eth does not resolve.");
    return { address: t };
  },
}));

import { FACTS_VERSION, WrappedPanel, fetchWrapped } from "@/features/panels/WrappedPanel";

const answer = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

afterEach(() => {
  session.wallet = null;
  vi.restoreAllMocks();
});

describe("fetchWrapped", () => {
  it("asks this app's own route past an old edge copy, and says the server's own sentence on a refusal", async () => {
    const urls: string[] = [];
    const ok = (async (u: string) => (urls.push(u), answer(200, RICH))) as unknown as typeof fetch;
    expect((await fetchWrapped(RICH.address, ok)).persona).toBe(RICH.persona);
    expect(urls).toEqual([`/w/${RICH.address}.json?v=${FACTS_VERSION}`]);
    await expect(fetchWrapped("0x1", (async () => answer(503, { error: "waits on a key" })) as unknown as typeof fetch)).rejects.toThrow("waits on a key");
    await expect(fetchWrapped("0x1", (async () => answer(500, "<html>")) as unknown as typeof fetch)).rejects.toThrow("Base Wrapped answered 500.");
  });
  it("uses the global fetch by default", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(200, EMPTY));
    expect((await fetchWrapped("0x1")).persona).toBe("the ghost");
  });
});

const at = (path: string) => render(<MemoryRouter initialEntries={[path]}><WrappedPanel /></MemoryRouter>);

describe("the Base Wrapped window", () => {
  it("waits for an address, then reads it and walks the slides", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => answer(200, RICH));
    at("/?do=wrapped");
    expect(screen.getByText(/as one card/)).toBeTruthy();
    const box = screen.getByLabelText("Wallet");
    await userEvent.type(box, `  ${RICH.address} `);
    await userEvent.click(screen.getByRole("button", { name: "Wrap" }));
    expect(await screen.findByText(/jesse.base.eth - base wrapped 2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back" })).toHaveProperty("disabled", true);
    for (let k = 0; k < 9; k++) await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("10 of 10")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByText("9 of 10")).toBeTruthy();

    // post: the link's picture is warmed first; a failed warm-up is nothing
    fetchSpy.mockRejectedValueOnce(new Error("x"));
    const post = screen.getByRole("link", { name: "Post on X" });
    post.addEventListener("click", (e) => e.preventDefault());
    await userEvent.click(post);
    expect(fetchSpy).toHaveBeenLastCalledWith(`${window.location.origin}/w/${RICH.address}-9.png`);

    // download: the server's own PNG, in the shape chosen
    const clicks: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(`${new URL(this.href).pathname}${new URL(this.href).search} ${this.download}`);
    });
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await userEvent.click(screen.getByRole("button", { name: "Save picture" }));
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await userEvent.click(screen.getByRole("radio", { name: "square 1:1" }));
    expect(screen.getByText("1080 x 1080 px")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Save picture" }));
    expect(clicks).toEqual([`/w/${RICH.address}-9.png ${RICH.address.slice(0, 10)}_wrapped_2026_9_story_Quadra.png`, `/w/${RICH.address}-9.png?f=square ${RICH.address.slice(0, 10)}_wrapped_2026_9_square_Quadra.png`]);
    expect(screen.getByText(/Saving the picture/)).toBeTruthy();

    // copy: the slide's link; a refused clipboard is still said as copied
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/w/${RICH.address}-9`);
    expect(screen.getByText("Link copied.")).toBeTruthy();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
  });

  it("reads the connected wallet, and names a wallet without a Basename by its short address", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(200, EMPTY));
    session.wallet = { kind: "ready", account: EMPTY.address };
    at("/");
    expect(screen.getByRole("status").textContent).toContain("Reading");
    await waitFor(() => expect(screen.getByText(/- base wrapped 2026/)).toBeTruthy());
  });

  it("says why a name could not be wrapped, and ignores a wallet that is not ready", async () => {
    session.wallet = { kind: "wrongChain" };
    at("/?a=nobody.base.eth");
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "nobody.base.eth does not resolve.");
  });

  it("drops an answer that arrives after the address changed", async () => {
    let release!: (r: Response) => void;
    vi.spyOn(globalThis, "fetch").mockImplementationOnce(() => new Promise((done) => (release = done))).mockResolvedValue(answer(200, EMPTY));
    at(`/?a=${RICH.address}`);
    await waitFor(() => expect(release).toBeTypeOf("function"));
    const box = screen.getByLabelText("Wallet");
    await userEvent.clear(box);
    await userEvent.type(box, EMPTY.address);
    await userEvent.click(screen.getByRole("button", { name: "Wrap" }));
    await waitFor(() => expect(screen.getByText(/- base wrapped 2026/)).toBeTruthy());
    release(answer(200, RICH));
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByText(/jesse.base.eth/)).toBeNull();
  });
});
