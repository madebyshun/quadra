import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AT, blockLine, LIVENESS_MS, loaded, nextBlock, phaseAt, shouldPlayIntro, ZOOM_MS } from "@/intro/photo";
import { PulseContext } from "@/ui/usePulse";
import { fakePulse, pulse } from "./pulseFake";
import { PhotoIntro } from "@/intro/PhotoIntro";

/** The photo intro: mist reveal, beam impact+hitstop, icon, perceptual loading, completion hitstop, liveness. */

afterEach(() => vi.useRealTimers());

describe("the intro's arithmetic", () => {
  it("advances through mist, beam, icon, welcome, full hitstop, and menu", () => {
    expect(
      [0, AT.beam - 1, AT.beam, AT.icon - 1, AT.icon, AT.welcome - 1, AT.welcome, AT.full - 1, AT.full, AT.menu - 1, AT.menu, 99_999].map(
        phaseAt,
      ),
    ).toEqual([
      "mist",
      "mist",
      "beam",
      "beam",
      "icon",
      "icon",
      "welcome",
      "welcome",
      "full",
      "full",
      "menu",
      "menu",
    ]);
    expect(loaded(AT.welcome - 5)).toBe(0);
    expect(loaded(AT.welcome)).toBe(0);
    // Front-loaded perceptual curve: midpoint is noticeably past 50% and locks at 1 entering full hitstop
    const mid = loaded((AT.welcome + AT.full) / 2);
    expect(mid).toBeGreaterThan(0.55);
    expect(mid).toBeLessThan(0.75);
    expect(loaded(AT.full)).toBe(1);
    expect(loaded(AT.menu + 50)).toBe(1);
  });

  it("keeps the displayed Base block monotonic even when a stale lower block arrives", () => {
    expect(nextBlock(null, null)).toBeNull();
    expect(nextBlock(null, 59_407_813)).toBe(59_407_813);
    expect(nextBlock(59_407_813, 59_407_810)).toBe(59_407_813);
    expect(nextBlock(59_407_813, null)).toBe(59_407_813);
    expect(nextBlock(59_407_813, 59_407_815)).toBe(59_407_815);
  });

  it("says the latest block, or that it is still reading it", () => {
    expect(blockLine(null)).toBe("base 8453 / reading the latest block");
    expect(blockLine(59407813)).toBe("base 8453 / block 59,407,813");
  });

  it("plays only for a bare load where motion is welcome", () => {
    const media = (reduce: boolean) => () => ({ matches: reduce });
    expect(shouldPlayIntro({ search: "", matchMedia: media(false) })).toBe(true);
    expect(shouldPlayIntro({ search: "do=basket", matchMedia: media(false) })).toBe(false);
    expect(shouldPlayIntro({ search: "", matchMedia: media(true) })).toBe(false);
    expect(shouldPlayIntro({ search: "", matchMedia: undefined })).toBe(false);
  });
});

describe("the intro on screen", () => {
  function mount(onDone = vi.fn()) {
    let t = 0;
    const clock = () => t;
    vi.useFakeTimers({ toFake: ["setTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    const view = render(<PhotoIntro onDone={onDone} clock={clock} />);
    const to = async (ms: number) => {
      t = ms;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });
    };
    return { view, to, onDone };
  }

  it("lifts mist, flashes the beam, shows the icon, loads to a 100% completion hitstop, and zooms into the desktop", async () => {
    const { to, onDone } = mount();
    const dialog = screen.getByRole("dialog", { name: "quadra is starting" });
    expect(dialog).toHaveClass("pintro--mist");
    expect(screen.getByRole("img", { name: /daisy meadow/ })).toBeInTheDocument();

    await to(AT.beam + 20);
    expect(dialog).toHaveClass("pintro--beam");
    expect(screen.queryByRole("progressbar")).toBeNull();

    await to(AT.icon + 20);
    expect(dialog).toHaveClass("pintro--icon");
    expect(screen.queryByRole("progressbar")).toBeNull();

    await to((AT.welcome + AT.full) / 2);
    expect(dialog).toHaveClass("pintro--welcome");
    expect(screen.getByText("welcome to quadra")).toBeInTheDocument();
    const midVal = Number(screen.getByRole("progressbar").getAttribute("aria-valuenow"));
    expect(midVal).toBeGreaterThan(55);
    expect(midVal).toBeLessThan(75);

    await to(AT.full + 30);
    expect(dialog).toHaveClass("pintro--full");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");

    await to(AT.menu + 10);
    expect(dialog).toHaveClass("pintro--zoom");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ZOOM_MS);
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(null);
  });

  it("guarantees liveness and finishes even if requestAnimationFrame stalls in a background tab", async () => {
    const onDone = vi.fn();
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
    try {
      render(<PhotoIntro onDone={onDone} clock={() => 0} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LIVENESS_MS + ZOOM_MS);
      });
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(onDone).toHaveBeenCalledWith(null);
    } finally {
      rafSpy.mockRestore();
    }
  });

  it("goes straight to the desktop on Esc, Enter, Space, Skip, or clicking the screen", async () => {
    for (const how of ["esc", "enter", "space", "skip", "click"] as const) {
      const { to, onDone, view } = mount();
      await to(AT.welcome + 100);
      if (how === "esc") {
        fireEvent.keyDown(window, { key: "a" });
        fireEvent.keyDown(window, { key: "Escape" });
        fireEvent.keyDown(window, { key: "Escape" });
      }
      if (how === "enter") fireEvent.keyDown(window, { key: "Enter" });
      if (how === "space") fireEvent.keyDown(window, { key: " " });
      if (how === "skip") fireEvent.click(screen.getByRole("button", { name: "skip" }));
      if (how === "click") fireEvent.click(screen.getByRole("dialog"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ZOOM_MS);
      });
      expect(onDone, how).toHaveBeenCalledTimes(1);
      expect(onDone, how).toHaveBeenCalledWith(null);
      view.unmount();
      vi.useRealTimers();
    }
  });

  it("shows the welcome box with the latest block the page's pulse has read", async () => {
    const live = fakePulse({ kind: "live", pulse: pulse(59_407_813), history: [] });
    let t = 0;
    render(
      <PulseContext.Provider value={live.store}>
        <PhotoIntro onDone={vi.fn()} clock={() => t} />
      </PulseContext.Provider>,
    );
    t = AT.welcome + 100;
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
    });
    expect(screen.getByText("welcome to quadra")).toBeInTheDocument();
    expect(screen.getByText("base 8453 / block 59,407,813")).toBeInTheDocument();
  });

  it("steps aside to the desktop when the photograph cannot load", () => {
    const onDone = vi.fn();
    render(<PhotoIntro onDone={onDone} clock={() => 0} />);
    fireEvent.error(screen.getByRole("img", { name: /daisy meadow/ }));
    expect(onDone).toHaveBeenCalledWith(null);
  });

  it("runs on the page's own clock when none is given", () => {
    const { unmount } = render(<PhotoIntro onDone={vi.fn()} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    unmount();
  });
});
