import { useEffect, useState } from "react";
import { BRAND } from "@/brand";
import { burnMinOut, burnTx, mayBurn, routesOf, type CoinRoutes as Read } from "@/lib/feeRoutes";
import { creatorBps, ofWholeFee } from "@/lib/feeBuilder";
import { messageOf } from "@/lib/errors";
import { NATIVE, poolKeyOf, quoteV4, zeroForOneFor } from "@/lib/v4swap";
import { chainToken } from "@/skills/chaintoken";
import { explorer, short, tokenAmount } from "@/skills/format";
import type { LaunchRecord } from "@/skills/launchpad";
import { Gel } from "@/ui/Gel";
import { useWalletSession } from "@/ui/WalletProvider";
import { TxStepList, useTxSteps } from "@/features/panels/TxSteps";

/**
 * A v4 coin's fee builder on its page: where every fee goes, frozen at launch, and what waits to be
 * burnt. The creator recipient and the protocol recipient (the contract's rule) see Burn: what waits
 * buys the coin in its own pool and sends it to 0x…dEaD, at no less than 1% under the Quoter's figure.
 */
export function CoinRoutes({ token, symbol, record }: { token: string; symbol: string; record: LaunchRecord }) {
  const { wallet, signingProvider } = useWalletSession();
  const me = wallet?.kind === "ready" ? wallet.account : null;
  const [view, setView] = useState<{ readonly read: Read; readonly quote: { readonly symbol: string; readonly decimals: number } } | "reading" | { readonly problem: string }>("reading");
  const [fresh, setFresh] = useState(0);
  const steps = useTxSteps();

  useEffect(() => {
    let live = true;
    setView("reading");
    (async () => {
      const [read, pool] = await Promise.all([routesOf(record.factory, token), poolKeyOf(token)]);
      const q = pool?.quote ?? NATIVE;
      const quote = q.toLowerCase() === NATIVE ? { symbol: "ETH", decimals: 18 } : await chainToken(q).then((t) => ({ symbol: t.symbol, decimals: t.decimals }));
      return { read, quote };
    })().then(
      (v) => live && setView(v),
      (e: unknown) => live && setView({ problem: messageOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [record, token, fresh]);

  if (view === "reading") return <p className="dim">Reading {symbol}&apos;s fee builder…</p>;
  if ("problem" in view) return <p className="tx__warn">The fee builder was not checked — {view.problem}</p>;
  const { routes, burnable, protocol } = view.read;
  const can = me !== null && mayBurn(me, protocol);

  const onBurn = async () => {
    const done = await steps.run(signingProvider(), me!, [
      {
        label: `Burn: buy ${symbol} with ${tokenAmount(burnable, view.quote.decimals, 8)} ${view.quote.symbol} and send it to 0x…dEaD`,
        build: async () => {
          const pool = await poolKeyOf(token);
          if (!pool) throw new Error(`${token} has no pool on this app's launchpad. Nothing was sent.`);
          const quoted = await quoteV4(pool.key, zeroForOneFor(pool, "buy"), burnable);
          return burnTx(record.factory, token, burnable, burnMinOut(quoted.amountOut));
        },
      },
    ]);
    if (done !== null) setFresh((n) => n + 1);
  };

  const line = (name: string, bps: number, to?: string | null) =>
    bps === 0 ? null : (
      <li key={name}>
        {name} {ofWholeFee(bps)}
        {to ? (
          <>
            {" "}
            to{" "}
            <a className="mono" href={explorer.address(to)} target="_blank" rel="noopener noreferrer">
              {short(to)}
            </a>
          </>
        ) : null}
      </li>
    );

  return (
    <fieldset className="group" aria-label="Fee builder">
      <legend>fee builder</legend>
      <ul className="notes">
        <li>protocol 20%</li>
        {line("burn", routes.burnBps)}
        {line("rewards", routes.rewardsBps, routes.rewards)}
        {line("wallet", routes.walletBps, routes.wallet)}
        {line("creator", creatorBps(routes), record.creatorRecipient)}
      </ul>
      <p className="dim">frozen at launch. the coin side of the burn share is burnt at every collect; the {view.quote.symbol} side waits here to buy the coin back. only {BRAND.name}'s treasury may press the buyback, because whoever presses it names the least it must buy.</p>
      {routes.burnBps > 0 ? (
        <p>
          waiting to burn: <span className="mono">{tokenAmount(burnable, view.quote.decimals, 8)}</span> {view.quote.symbol}
        </p>
      ) : null}
      {can && burnable > 0n ? (
        <>
          <Gel onClick={() => void onBurn()} disabled={steps.running}>
            Buy back &amp; burn
          </Gel>
          <TxStepList states={steps.states} label="Burn progress" />
        </>
      ) : null}
    </fieldset>
  );
}
