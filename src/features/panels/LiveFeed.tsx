import { useEffect, useState } from "react";
import { launchpadActivity, type IndexedActivity } from "@/adapters/http/indexer";
import { explorer, quoteAmountText, short } from "@/skills/format";
import { messageOf } from "@/lib/errors";
import "./LiveFeed.css";

/** How often the feed asks the index again. The route is cached 10–15 s at the edge. */
export const FEED_POLL_MS = 30_000;

/** "now", "4m", "3h", "2d" — a feed line's age. */
export function feedAge(at: number, nowSec: number): string {
  const s = Math.max(0, nowSec - at);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

/** One feed line in words. Every figure is read from the chain by the index; nothing is rounded up. */
export function feedLine(a: IndexedActivity): string {
  const coin = a.symbol ? `$${a.symbol}` : short(a.token);
  if (a.kind === "launch") return `launched ${coin}${a.quoteSymbol ? ` / ${a.quoteSymbol}` : ""}`;
  const amount = a.quote !== null && a.quoteSymbol ? ` · ${quoteAmountText(a.quote, a.quoteSymbol)}` : "";
  return `${a.kind === "buy" ? "bought" : "sold"} ${coin}${amount}`;
}

type State = { readonly rows: readonly IndexedActivity[] } | "reading" | { readonly problem: string };

/**
 * The launchpad's live feed: its newest launches and trades, each a link to its transaction. A failed
 * read says so; an empty feed is "nothing yet", never a made-up line.
 */
export function LiveFeed({ onOpen, now = () => Date.now() }: { readonly onOpen?: (token: string, symbol?: string) => void; readonly now?: () => number }) {
  const [state, setState] = useState<State>("reading");
  useEffect(() => {
    let alive = true;
    const read = () =>
      launchpadActivity().then(
        (rows) => alive && setState({ rows }),
        (e: unknown) => alive && setState((prev) => (typeof prev === "object" && "rows" in prev ? prev : { problem: messageOf(e) })),
      );
    void read();
    const id = setInterval(read, FEED_POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const nowSec = Math.floor(now() / 1000);
  return (
    <section className="feed" aria-label="Live activity">
      <h4 className="feed__title">
        <span className="feed__dot" aria-hidden="true" /> live / on chain
      </h4>
      {state === "reading" ? (
        <p className="dim">Reading the launchpad&apos;s latest activity…</p>
      ) : "problem" in state ? (
        <p className="tx__warn">The live feed could not be read: {state.problem}</p>
      ) : state.rows.length === 0 ? (
        <p className="dim">No launch or trade yet.</p>
      ) : (
        <ul className="feed__list">
          {state.rows.map((a) => (
            <li key={`${a.tx}:${a.kind}:${a.token}`} className={`feed__row feed__row--${a.kind}`}>
              <span className="feed__age mono">{feedAge(a.at, nowSec)}</span>
              {onOpen ? (
                <button type="button" className="feed__what" onClick={() => onOpen(a.token, a.symbol ?? undefined)}>
                  {feedLine(a)}
                </button>
              ) : (
                <span className="feed__what">{feedLine(a)}</span>
              )}
              <span className="feed__who mono dim">{a.who ? short(a.who) : "sender not read"}</span>
              <a className="feed__tx" href={explorer.tx(a.tx)} target="_blank" rel="noopener noreferrer" aria-label={`Transaction ${a.tx}`}>
                tx
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
