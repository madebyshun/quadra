import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FORMATS,
  SLIDES,
  SUMMARY,
  WrappedFramed,
  WrappedOg,
  WrappedTeaser,
  avatarOf,
  dayOf,
  fit,
  heroOf,
  holdOf,
  hourOf,
  isFormat,
  keyLine,
  monthsOf,
  padsLine,
  pct,
  plural,
  rankOf,
  readTo,
  rhythmOf,
  ticker,
  usd,
  volumeOf,
  weekdaysOf,
  wrapHome,
  wrapPost,
  xOf,
  type Format,
} from "@/features/panels/WrappedCard";
import { CUT, EMPTY, RICH, VAULT } from "./wrappedFixture";

const text = (svg: string) => svg.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const draw = (w: typeof RICH, i: number, format: Format = "story") => renderToStaticMarkup(<WrappedFramed w={w} i={i} format={format} />);

describe("the Base Wrapped slides", () => {
  it("draws every slide of every year in every shape without a NaN", () => {
    for (const w of [RICH, EMPTY, CUT, VAULT, { ...RICH, streak: undefined as never }])
      for (let i = 0; i < SLIDES; i++)
        for (const f of Object.keys(FORMATS) as Format[]) {
          const svg = draw(w, i, f);
          expect(svg, `${w.address} ${i} ${f}`).not.toContain("NaN");
          expect(svg).toContain(`slide ${i + 1} of ${SLIDES}`);
        }
  });

  it("says each slide's one idea for a busy year", () => {
    expect(text(draw(RICH, 0))).toContain("top 0.2% of active wallets");
    expect(text(draw(RICH, 1))).toContain("4,200");
    expect(text(draw(RICH, 2))).toContain("trades in one month");
    expect(text(draw(RICH, 3))).toContain("the busiest day of its week");
    expect(text(draw(RICH, 4))).toContain("type 1 of 8");
    expect(text(draw(RICH, 5))).toContain("900 buys");
    expect(text(draw(RICH, 6))).toContain("$ZORA");
    expect(text(draw(RICH, 6))).toContain("launched on zora");
    expect(text(draw(RICH, 7))).toContain("+$32k");
    expect(text(draw(RICH, 8))).toContain("3 fake tokens");
    expect(text(draw(RICH, SUMMARY))).toContain("9000+");
  });

  it("says not yet, never a zero dressed as a fact, for an empty year", () => {
    expect(text(draw(EMPTY, 1))).toContain("read straight from base");
    expect(text(draw(EMPTY, 2))).toContain("nothing moved");
    expect(text(draw(EMPTY, 3))).toContain("no trading days yet.");
    expect(text(draw(EMPTY, 5))).toContain("not read");
    expect(text(draw(EMPTY, 6))).toContain("no coins traded yet.");
    expect(text(draw(EMPTY, 7))).toContain("nothing sold, nothing counted.");
    expect(text(draw(EMPTY, 8))).toContain("no one tried to trick it.");
    expect(text(draw(EMPTY, SUMMARY))).toContain("nothing moved on base");
    expect(text(draw(VAULT, 2))).toContain("3 moves in one month");
  });

  it("marks a cut year as a floor, and a losing one in red", () => {
    expect(text(draw(CUT, 5))).toContain("7+");
    expect(text(draw(CUT, 7))).toContain("-&lt;$0.01");
    expect(text(draw(CUT, 7))).toContain("every year has its lessons.");
    expect(text(draw(CUT, 8))).toContain("fake token ");
    expect(text(draw(CUT, 8))).toContain("1+");
  });

  it("has its own share picture for no wallet, with no figure invented, widened (never cropped) to another shape", () => {
    const own = renderToStaticMarkup(<WrappedTeaser />);
    expect(text(own)).toContain("what were you?");
    expect(own).toContain('viewBox="0 0 1600 900"');
    expect(renderToStaticMarkup(<WrappedTeaser width={1200} height={630} />)).toMatch(/viewBox="-57\.1\d* 0 1714\.2\d* 900"/);
  });

  it("previews a bare link in landscape", () => {
    const rich = text(renderToStaticMarkup(<WrappedOg w={RICH} />));
    for (const s of ["9000+", "over 9000", "money printer", "1,500", "900 buys . 600 sells", "+$32k", "140x", "top 0.2%"]) expect(rich).toContain(s);
    const empty = text(renderToStaticMarkup(<WrappedOg w={EMPTY} />));
    expect(empty).toContain("nothing moved on base");
    expect(empty).toContain("not yet");
    expect(empty).not.toContain("top ");
    const cut = text(renderToStaticMarkup(<WrappedOg w={CUT} />));
    expect(cut).toContain("7+");
    expect(cut).toContain("1+");
    expect(cut).toContain("-&lt;$0.01");
    expect(text(renderToStaticMarkup(<WrappedOg w={{ ...VAULT, streak: undefined as never, lures: 2, capped: false }} />))).not.toContain("2+");
  });
});

describe("the card's words", () => {
  it("names the giant figure from what was read", () => {
    expect(heroOf(RICH).hero).toBe("4,200");
    expect(heroOf(CUT)).toEqual({ hero: "7+", sub: "transfers sent on base in 2026" });
    expect(heroOf(VAULT).hero).toBe("12+");
    expect(heroOf({ ...VAULT, capped: false }).hero).toBe("12");
    expect(heroOf({ ...CUT, capped: false }).hero).toBe("7");
    expect(heroOf(EMPTY).hero).toBe("0");
    expect(rankOf({ ...RICH, top: undefined as never })).toBeNull();
  });

  it("writes amounts, hours, holds and shares as people say them", () => {
    expect(ticker(null)).toBe("none");
    expect(volumeOf(RICH)).toBe("12 eth + $3.2k usdc");
    expect(volumeOf({ ...RICH, ethMoved: 0.5, usdcMoved: 0 })).toBe("0.5 eth");
    expect(volumeOf({ ...EMPTY, ethMoved: undefined as never, usdcMoved: undefined as never })).toBe("none");
    expect(hourOf(null).tag).toBe("never sent");
    expect(hourOf(undefined).when).toBe("none");
    expect(hourOf(0)).toEqual({ when: "12 am utc", tag: "night owl" });
    expect(hourOf(9).tag).toBe("early bird");
    expect(hourOf(12)).toEqual({ when: "12 pm utc", tag: "day trader" });
    expect(hourOf(20).tag).toBe("after hours");
    expect(keyLine(RICH).line).toBe("public for 6 months");
    expect(keyLine(VAULT).line).toBe("its public key is on chain");
    expect(keyLine(CUT).stamp).toBe("key hidden");
    expect(keyLine(EMPTY).stamp).toBe("key not read");
    expect(fit("", 100, 50)).toBe(50);
    expect(usd(2_500_000)).toBe("+$2.5m");
    expect(usd(-50)).toBe("-$50");
    expect(usd(5.678)).toBe("+$5.67");
    expect(usd(0.001)).toBe("+<$0.01");
    expect(xOf(140.7)).toBe("140x");
    expect(xOf(3.27)).toBe("3.2x");
    expect(holdOf(0.001)).toBe("1 min");
    expect(holdOf(1)).toBe("1 hour");
    expect(holdOf(5)).toBe("5 hours");
    expect(holdOf(100)).toBe("4 days");
    expect(pct(1, 1000)).toBe("<1%");
    expect(pct(0, 0)).toBe("0%");
    expect(plural(1, "sell")).toBe("1 sell");
    expect(plural(2000, "sell")).toBe("2,000 sells");
    expect(padsLine(undefined)).toBeNull();
    expect(padsLine({ zora: 0 })).toBeNull();
    expect(padsLine({ zora: 3, elsewhere: 1 })).toBe("launched on zora 75% . elsewhere 25%");
    expect(isFormat(null)).toBe(false);
    expect(isFormat("constructor")).toBe(false);
    expect(isFormat("wide")).toBe(true);
  });

  it("reads days into months, weekdays, runs and dates", () => {
    expect(readTo(null)).toBeNull();
    expect(readTo(undefined)).toBeNull();
    expect(readTo("2026-01-03")).toBe(2);
    expect(readTo("nonsense")).toBeNull();
    expect(dayOf("2026-03-09")).toBe("9 mar");
    expect(dayOf("2026-13-09")).toBe("9 ");
    expect(monthsOf([1, 2])[0]).toBe(3);
    expect(weekdaysOf([1, 0, 0, 0, 2])).toEqual([2, 0, 0, 1, 0, 0, 0]);
    expect(rhythmOf([0, 1, 3, 0, 1])).toEqual({ active: 3, run: 2, peak: { day: "3 jan", count: 3 } });
    expect(rhythmOf([])).toEqual({ active: 0, run: 0, peak: null });
    expect(avatarOf("0x0abc")).toEqual({ bg: "#0052ff", fg: "#fffdf5" });
    expect(avatarOf("")).toEqual(avatarOf("0x0"));
    expect(avatarOf("0xzz")).toEqual(avatarOf("0x0"));
  });

  it("shares Base Wrapped's own link, never the wallet's, and posts the year in its own figures", () => {
    expect(wrapHome("https://q.xyz")).toBe("https://q.xyz/base-wrapped-2026");
    expect(wrapHome()).toBe(`${window.location.origin}/base-wrapped-2026`);
    const post = decodeURIComponent(wrapPost(RICH, "https://q.xyz"));
    expect(post).toContain("jesse.base.eth's 2026 on base: power level 9,000, money printer, top 0.2% of active base wallets");
    expect(post).toContain("- 1,500 trades, +$32k realized");
    expect(post).toContain("- best x: 140x on $ZORA");
    expect(post).toContain("- 3 fake tokens sent to it");
    expect(post.endsWith("what were you? https://q.xyz/base-wrapped-2026")).toBe(true);
    expect(post.toLowerCase()).not.toContain(RICH.address.toLowerCase());
    const quiet = decodeURIComponent(wrapPost({ ...EMPTY, streak: undefined as never }));
    expect(quiet).toContain("power level 0, the ghost");
    expect(quiet).not.toContain("busiest");
    expect(decodeURIComponent(wrapPost({ ...CUT, trades: { ...CUT.trades!, pnl: null } }))).toContain("- 7+ trades\n");
  });
});
