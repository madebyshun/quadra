import { Link } from "react-router-dom";
import { BRAND } from "@/brand";
import { CONTRACTS } from "@/config/chain";
import { BOT_PATH } from "@/server/botPath";
import { explorer, short } from "@/skills/format";
import { Crt } from "@/ui/Crt";
import { SiteFooter, SiteHeader } from "@/pages/SiteChrome";

/**
 * /builders (owner, 2026-12-04: "a campaign to help builders launch coins here, paired with stocks"):
 * how a project launches its coin here, from the app, from an agent, or with no wallet at all, and what it
 * earns. Every figure is the deployed contract's (80% creator, 1% or 3%, 5% to an approved referrer); no
 * partnership, grant or reward is promised here.
 */
export function Builders() {
  const origin = location.origin;
  const factory = CONTRACTS.launchFactoryV3;
  const example = JSON.stringify({ command: "launch NVIDIA Cat $NVCAT with NVDAc 1%", account: "0xYourBaseAddress" });
  return (
    <div className="about docs">
      <SiteHeader current="builders" id="builders-top" navLabel="Builder navigation" brandTo="/about" />
      <main className="docs__main">
        <header className="docs__intro">
          <h1>Launch your coin on <em>{BRAND.name}.</em></h1>
          <p>Pair it with a stock or with ETH on Base. Keep 80% of every trading fee, for good.</p>
        </header>
        <div className="docs__layout">
          <nav className="docs__toc" aria-label="On this page">
            <a href="#why">Why launch here</a>
            <a href="#app">From the app</a>
            <a href="#agent">From your agent</a>
            <a href="#nowallet">With no wallet</a>
            <a href="#referrals">For apps and agents</a>
            <a href="#before">Before you launch</a>
          </nav>
          <article className="docs__article">
            <section className="docs__section" id="why">
              <h2>Why launch here</h2>
              <ul className="notes">
                <li>Pair your coin with a Coinbase tokenized stock (NVDAc, TSLAc, GOOGLc and more) or with ETH. Your coin trades against that asset in its own Uniswap v4 pool.</li>
                <li>80% of every trading fee goes to you. Collect it any time from the Wallet window, or send it to another wallet.</li>
                <li>You pick the fee: 1% or 3% a trade. Snipers pay up to 50% in the first 15 seconds, falling to your fee.</li>
                <li>1,000,000,000 supply and no admin: nobody can mint more, pause it or take the liquidity out. The factory has no code path that removes it.</li>
              </ul>
            </section>
            <section className="docs__section" id="app">
              <h2>From the app</h2>
              <p>Open Launch, name your coin, choose its pair and fee, review, and sign once in your own wallet. A first buy in a stock is one exact approval, then the launch.</p>
              <p><Link to="/?do=launch">Open Launch</Link></p>
            </section>
            <section className="docs__section" id="agent">
              <h2>From your agent</h2>
              <p>One request returns the unsigned transactions and, beside them, <code>sendCalls</code>: <code>{"{ chain, calls: [{ to, value, data }] }"}</code>, the shape a wallet that takes a batch of calls signs as it is. Nothing is signed by {BRAND.name}.</p>
              <Crt label="Prepare a launch">{`curl -fsS -X POST "${origin}${BOT_PATH}" -H 'content-type: application/json' -d '${example}'`}</Crt>
              <p><code>GET {BOT_PATH}</code> lists every command. See also <Link to="/developers">Developers</Link>.</p>
            </section>
            <section className="docs__section" id="nowallet">
              <h2>With no wallet</h2>
              <p>Ask an agent with the {BRAND.name} MCP tools to launch for you (<code>{BRAND.toolPrefix}_launch_for_me</code>), or run <code>{BRAND.slug} launch</code> in a terminal. {BRAND.name}&apos;s launch wallet pays the gas and hands the creator fee to the wallet you name. A few a day per wallet.</p>
            </section>
            <section className="docs__section" id="referrals">
              <h2>For apps and agents</h2>
              <p>An app or agent that brings launches here can earn 5% of the trading fees of every coin it brings, recorded on chain for good when the coin launches. A referrer counts once the protocol approves its address. Ask on X: {BRAND.x}.</p>
            </section>
            <section className="docs__section" id="before">
              <h2>Before you launch</h2>
              <ul className="notes">
                <li>The contracts are verified on Sourcify and not audited.{factory ? <> Factory: <a href={explorer.address(factory)}>{short(factory)}</a>.</> : null}</li>
                <li>A launch cannot be undone. The coin and its pool exist for good once confirmed.</li>
                <li>Coinbase tokenized stocks are only for eligible persons outside the U.S.</li>
              </ul>
            </section>
          </article>
        </div>
      </main>
      <SiteFooter navLabel="Builder footer" topId="builders-top" />
    </div>
  );
}
