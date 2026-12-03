import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { row, type Report } from "@/skills/types";
import { chainFacts, heroSize, keyCard, keyLink, keyPost, KeyShare, KeySvg } from "@/features/panels/KeyShare";
import { ReportView } from "@/features/panels/ReportView";
import { settle } from "./helpers";
import { PulseContext } from "@/ui/usePulse";
import { fakePulse, pulse } from "./pulseFake";

const drawCard = vi.fn();
vi.mock("@/features/panels/BaseCard", async (orig) => ({ ...(await orig<typeof import("@/features/panels/BaseCard")>()), drawCard: (s: unknown) => drawCard(s) }));

/**
 * The Key Check card (v2: a type of wallet, one giant figure, three facts), from rows written exactly as
 * `keyCheck` writes them — jesse.base.eth as it read on 2026-12-03 (a Coinbase Smart Wallet: two passkeys,
 * two owners never seen sending), and the owner's treasury (an EIP-7702 wallet, 184 tx on Base).
 */

const JESSE = "0x2211d1D0020DAEA8039E46Cf1367962070d77DA9";
const TREASURY = "0xD5C1dFc036F9911348EA8065F73c8123f4013FAB";
const PASSKEY = "passkey (P-256): its public key is stored in this wallet on chain, and P-256 is an elliptic curve too";

const jesse: Report = {
  title: `Key Check — ${JESSE}`,
  rows: [
    row("Key exposure", "exposed or not fully checked: see the amber lines. Nothing is confirmed broken.", { tone: "warn" }),
    row("Address", JESSE),
    row("Name", "jesse.base.eth resolves to this address"),
    row("What it is", "a Coinbase Smart Wallet, 4 owners: as exposed as its owners"),
    row("Owner 1", PASSKEY, { tone: "warn" }),
    row("Owner 2", PASSKEY, { tone: "warn" }),
    row("Owner 3", "0xF4EB…d26A: no public key seen: nothing sent on Base, Ethereum", { tone: "ok" }),
    row("Owner 4", "0x0fD0…bF76: no public key seen: nothing sent on Base, Ethereum", { tone: "ok" }),
    row("Held on Base", "$12,039.77: 7.5452 ETH ($12,039.77)"),
  ],
  notes: [],
  sources: [],
};

const base = [
  row("Key exposure", "exposed", { tone: "warn" }),
  row("Address", TREASURY),
  row("What it is", "a wallet with an EIP-7702 delegation to 0x63c0…E32B: the original key still signs", { tone: "warn" }),
  row("Public key", "public key on chain: sent 184 tx on Base, 4 tx on Ethereum", { tone: "warn" }),
];
const since = (value: string) => row("Public since", value, { tone: "warn" });
const treasury: Report = { title: `Key Check — ${TREASURY}`, rows: [...base, since("3 Jun 2026 on Base (6 months): an EIP-7702 authorization it signed, sent by another account, block 46,843,172")], notes: [], sources: [] };
const withRows = (rows: Report["rows"]): Report => ({ ...treasury, rows });
const clean = [row("Key exposure", "no exposure found", { tone: "ok" }), row("Public key", "no public key seen: nothing sent on Base", { tone: "ok" })];

describe("chainFacts", () => {
  it("turns each chain's count into a fact", () => {
    expect(chainFacts("public key on chain: sent 1,184 tx on Base, 4 tx on Arbitrum One")).toEqual([
      { value: "1,184", label: "tx signed on base" },
      { value: "4", label: "tx signed on arbitrum one" },
    ]);
  });
});

describe("the Key Check card", () => {
  it("a smart wallet with passkeys is 'the passkey'", () => {
    expect(keyCard(jesse)).toEqual({
      address: JESSE,
      name: "jesse.base.eth",
      tone: "warn",
      headline: "KEY ON CHAIN",
      persona: "the passkey",
      why: "face id, on chain. p-256 is a curve too.",
      hero: "2 passkeys",
      heroSub: "public keys stored in the wallet itself",
      facts: [
        { value: "4", label: "owners" },
        { value: "2", label: "passkeys on chain" },
        { value: "0", label: "owner keys on chain" },
      ],
      held: "$12,039.77: 7.5452 ETH ($12,039.77)",
    });
  });

  it("a wallet whose first signature was a 7702 authorization is 'the delegator', led by its age", () => {
    expect(keyCard(treasury)).toMatchObject({
      persona: "the delegator",
      hero: "6 months",
      heroSub: "public key on base since 3 jun 2026",
      facts: [
        { value: "184", label: "tx signed on base" },
        { value: "4", label: "tx signed on ethereum" },
        { value: "7702", label: "authorization came first" },
      ],
      held: null,
      name: null,
    });
  });

  it("names a wallet by how long its key has been public", () => {
    const at = (age: string) => keyCard(withRows([...base, since(`1 Jan 2020 on Base (${age}): a transaction it sent, block 1`)]))!.persona;
    expect(at("6 years 2 months")).toBe("the og");
    expect(at("11 months")).toBe("the regular");
    expect(at("2 months")).toBe("the newcomer");
    expect(at("12 days")).toBe("the newcomer");
  });

  it("without a date: the signer, the ghost, the unknown, the council", () => {
    expect(keyCard(withRows(base))).toMatchObject({ persona: "the signer", hero: "public", heroSub: "sent 184 tx on base, 4 tx on ethereum" });
    expect(keyCard(withRows(clean))).toMatchObject({ persona: "the ghost", tone: "ok", headline: "KEY HIDDEN", hero: "hidden", facts: [{ value: "0", label: "tx signed" }] });
    // a token row it could not read says nothing about keys
    expect(keyCard(withRows([...clean, row("Held on Base", "not checked", { tone: "warn" })]))!.persona).toBe("the ghost");
    expect(keyCard(withRows([clean[0]!, row("Public key", "no public key seen")]))!.persona).toBe("the ghost");
    expect(keyCard(withRows([row("Key exposure", "x", { tone: "warn" }), row("What it is", "not checked", { tone: "warn" })]))).toMatchObject({
      persona: "the unknown",
      headline: "NOT FULLY CHECKED",
      hero: "unread",
      tone: "warn",
      facts: [],
    });
    const safe = withRows([row("Key exposure", "x", { tone: "warn" }), row("What it is", "a Safe, 2 of 3 owners"), row("Owner 1", "0x0fD0…bF76: public key on chain: sent 2 tx on Ethereum", { tone: "warn" })]);
    expect(keyCard(safe)).toMatchObject({ persona: "the council", hero: "1 owner key", facts: [{ value: "1", label: "owner" }, { value: "1", label: "owner keys on chain" }] });
  });

  it("a well-known wallet is named on the card even when no name resolved", () => {
    expect(keyCard({ ...jesse, rows: jesse.rows.filter((r) => r.label !== "Name") })!.name).toBe("jesse.base.eth");
  });

  it("one passkey is said in the singular", () => {
    expect(keyCard({ ...jesse, rows: jesse.rows.filter((r) => r.label !== "Owner 2") })!.hero).toBe("1 passkey");
  });

  it("is no card for another report", () => {
    expect(keyCard({ ...jesse, title: "Radar" })).toBeNull();
    expect(keyCard({ ...jesse, rows: jesse.rows.slice(1) })).toBeNull();
    expect(keyCard({ ...jesse, rows: [] })).toBeNull();
  });

  it("posts the type and the figure, with a link that runs the same check, and never says safe", () => {
    expect(keyLink(JESSE)).toBe(`${window.location.origin}/k/${JESSE}`);
    expect(keyLink(JESSE, "https://q.xyz")).toBe(`https://q.xyz/k/${JESSE}`);
    expect(decodeURIComponent(keyPost(keyCard(treasury)!))).toContain('0xD5C1…3FAB is "the delegator": 6 months, public key on base since 3 jun 2026. nothing is confirmed broken');
    const quiet = decodeURIComponent(keyPost(keyCard(withRows(clean))!));
    expect(quiet).toContain('is "the ghost": no signature seen on the chains read. not a guarantee.');
    expect(quiet).not.toMatch(/\bsafe\b/i);
  });

  it("sizes the hero to fit, never past 170", () => {
    expect(heroSize("hidden")).toBe(170);
    expect(heroSize("6 years 11 months")).toBe(88);
  });
});

describe("the picture", () => {
  it("draws the type, the figure, the stamp and the block; leaves what it holds off unless asked", () => {
    const c = keyCard(jesse)!;
    const { rerender } = render(<KeySvg c={c} when="now" block={65_446_213} />);
    const svg = screen.getByRole("img", { name: `Key Check card for ${JESSE}` });
    for (const t of ["jesse.base.eth is", "the passkey", "2 passkeys", "KEY ON CHAIN", "type 1 of 9", "65,446,213", "Scan to check", "opens this report only", "no wallet, nothing to sign"]) expect(svg).toHaveTextContent(t);
    expect(svg).not.toHaveTextContent("held on base");
    rerender(<KeySvg c={c} when="now" showHeld />);
    expect(screen.getByRole("img")).toHaveTextContent("$12,039held on base");
    rerender(<KeySvg c={keyCard(withRows(clean))!} when="now" showHeld />);
    expect(screen.getByRole("img")).toHaveTextContent("0xD5C1…3FAB is");
    expect(screen.getByRole("img")).toHaveTextContent("KEY HIDDEN");
    expect(screen.getByRole("img")).not.toHaveTextContent("held on base");
    rerender(<KeySvg c={keyCard(withRows([row("Key exposure", "x", { tone: "warn" })]))!} when="today" />);
    expect(screen.getByRole("img")).toHaveTextContent("today");
  });

  it("sits under a Key Check report, folded; ticking the box adds what it holds; downloads exactly the picture shown", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    drawCard.mockResolvedValueOnce({ toDataURL: () => "data:image/png;base64,AA" }).mockRejectedValueOnce(new Error("no canvas"));
    const live = fakePulse({ kind: "live", pulse: pulse(65_000_000), history: [] });
    render(
      <PulseContext.Provider value={live.store}>
        <ReportView report={jesse} />
      </PulseContext.Provider>,
    );
    expect(screen.getByText("Share as a picture")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: `Key Check card for ${JESSE}` })).toHaveTextContent("65,000,000");
    fireEvent.click(screen.getByRole("checkbox", { name: /show what it holds/ }));
    expect(screen.getByRole("img")).toHaveTextContent("held on base");
    fireEvent.click(screen.getByRole("button", { name: "Download picture" }));
    await settle();
    expect(drawCard).toHaveBeenCalledWith(screen.getByRole("img"));
    expect(click).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toHaveTextContent("Saved to your computer");
    fireEvent.click(screen.getByRole("button", { name: "Download picture" }));
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("no canvas");
  });

  it("offers no box when it read nothing it holds; posting asks for the link's card first, so it is cached", () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    render(<KeyShare c={keyCard(treasury)!} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Post on X" }));
    expect(fetched).toHaveBeenCalledWith(`${window.location.origin}/k/${TREASURY}.png`);
  });
});
