import { BRAND } from "@/brand";
import { BASE } from "@/config/chain";
import {
  PQ_BASE_CHAIN_ID,
  PQ_DOMAIN_LEAF,
  PQ_DOMAIN_MSG,
  PQ_DOMAIN_NODE,
  PQ_DOMAIN_WOTS,
  PQ_HEIGHT,
  PQ_LEAVES,
  PQ_MAX_BODY_CHARS,
  PQ_SCHEME,
  PQ_VERSION,
  WOTS_CHAINS,
  WOTS_CSUM_LEN,
  WOTS_MAX,
  WOTS_MSG_LEN,
} from "@/lib/pqVerify";
import { LAUNCHPAD_PATH } from "@/lib/surface";
import { SiteFooter, SiteHeader } from "@/pages/SiteChrome";
import { Crt } from "@/ui/Crt";
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import "./About.css";
import "./Docs.css";

const sections = [
  { id: "overview", title: "What it does" },
  { id: "tools", title: "What works today" },
  { id: "wallet", title: "Where your money sits" },
  { id: "sources", title: "Where the answers come from" },
] as const;

const PQ_FLOW_DIAGRAM = `browser CSPRNG (32-byte master seed, stays on your device)
│  downloads local .json backup (never sent to any server)
▼  keccak256 domain-separated derivation
16-leaf Mini-XMSS / WOTS+ tree (w = 16, 67 chains/leaf, height = 4)
│  32-byte Merkle root (pq.root)
▼  committed in 1 LaunchFactoryV3 tx on Base (8453)
ERC-7572 contractURI() on-chain metadata
│
├─ Token Verdict / Quantum Verdict: reads contractURI() from Base
├─ Sign locally (/verify): pick unused leaf #0..#15 in your browser
└─ Verify anywhere (/verify): 67 WOTS+ chains + 4 Merkle steps -> match root`;

const PQ_PARAMETERS: readonly { param: string; value: string; notes: string }[] = [
  { param: "Version / Scheme", value: `v${PQ_VERSION} · ${PQ_SCHEME}`, notes: "Hash-based one-time signatures inside a binary Merkle tree." },
  { param: "Hash function", value: "keccak256", notes: "Zero elliptic-curve dependency; same hash primitive native to EVM." },
  { param: "Winternitz width (w)", value: `16 (max step ${WOTS_MAX})`, notes: "4 bits per nibble across 32-byte digests." },
  { param: "WOTS+ chains / leaf", value: `${WOTS_CHAINS} (${WOTS_MSG_LEN} msg + ${WOTS_CSUM_LEN} csum)`, notes: "Checksum prevents forging higher-digit chains without knowing seeds." },
  { param: "Tree height / leaves", value: `height ${PQ_HEIGHT} (${PQ_LEAVES} leaves)`, notes: "Leaves #0 to #15; each leaf is strictly one-time use." },
  { param: "Chain binding", value: `Base Mainnet (${PQ_BASE_CHAIN_ID})`, notes: "Every statement body binds chainId, token address, and root." },
  { param: "Statement kinds", value: "launch · announcement · migration", notes: `Canonical JSON body, 1..${PQ_MAX_BODY_CHARS} UTF-8 characters.` },
  {
    param: "Domain tags",
    value: `${PQ_DOMAIN_WOTS}, ${PQ_DOMAIN_LEAF}, ${PQ_DOMAIN_NODE}, ${PQ_DOMAIN_MSG}`,
    notes: "Frozen cryptographic domain separators verified by unit tests.",
  },
  { param: "On-chain anchor", value: "ERC-7572 contractURI()", notes: "32-byte pq.root stored in the token's on-chain metadata JSON." },
];

const PQ_STATUS: readonly { component: string; status: "live" | "planned"; detail: string }[] = [
  {
    component: "LaunchFactoryV3 on Base (8453)",
    status: "live",
    detail: "0x006Da367654a487bb277fe25ff54f0fE0f741377 · 1B fixed supply, zero admin, locked Uniswap v4 LP, 15s anti-sniper, ETH or 65 U.S. stocks.",
  },
  {
    component: "Browser Mini-XMSS keygen + backup",
    status: "live",
    detail: "src/lib/pqSign.ts + Launch Advanced toggle. Generates 16-leaf tree locally and downloads .json backup before signing.",
  },
  {
    component: "Pure keccak256 verifier + /verify",
    status: "live",
    detail: "src/lib/pqVerify.ts + 3-tab /verify window (Link / Tx, Verify PQ proof, Sign PQ statement) and downloadable share card.",
  },
  {
    component: "Quantum Verdict + MCP tools",
    status: "live",
    detail: "src/skills/pq.ts + src/skills/verdict.ts + bundled MCP server check on-chain contractURI() for pq.root.",
  },
  {
    component: "PQ Identity Registry",
    status: "planned",
    detail: "Single on-chain PQ identity root able to sign multiple future launches under one creator key.",
  },
  {
    component: "On-chain XMSS fee vault",
    status: "planned",
    detail: "Verify XMSS proofs on-chain to gate creator fee claims or migration actions without ECDSA.",
  },
  {
    component: "Independent security audit",
    status: "planned",
    detail: "Contracts are verified on Sourcify today and remain unaudited.",
  },
];

function DocSection({ index, standalone, children }: { index: number; standalone: boolean; children: ReactNode }) {
  const section = sections[index]!;
  return standalone ? (
    <section id={section.id} className="docs__section" aria-labelledby={`docs-${section.id}`}>
      <h2 id={`docs-${section.id}`}>{section.title}</h2>
      {children}
    </section>
  ) : (
    <fieldset className="group"><legend>{section.title}</legend>{children}</fieldset>
  );
}

export function DocsBody({ standalone = false }: { standalone?: boolean }) {
  return (
    <>
      <DocSection index={0} standalone={standalone}>
        <p className="panel__lede">{BRAND.tagline}</p>
      </DocSection>

      {/*
        What works and what does not, in one place a person reads before trusting anything.
        Each line is a claim somebody can check in the app or on Base.
      */}
      <DocSection index={1} standalone={standalone}>
        <ul className="notes" aria-label="Works today">
          <li>
            Research: see what launched on Base in the last hour, read from the chain, with each
            launchpad named and every hook that can take a cut of a trade flagged.
          </li>
          <li>
            Safety (Token Verdict, Key Check &amp; Quantum Verdict): a real buy and sell of a token,
            run on Base without sending anything, before you buy it, plus owner powers, holders,
            launcher, market, ECDSA key exposure on any Base address or Basename, and whether a
            token commits a post-quantum root in <code>contractURI()</code>. A check that could not
            run says so; it never reads as a pass.
          </li>
          <li>The Terminal: every skill above, typed.</li>
          <li>
            Markets &amp; Trade: live prices, on-chain charts and Chainlink NAV drift for Base crypto
            and Coinbase&apos;s tokenized stocks.
          </li>
          <li>
            Treasury Basket: choose a weighted mix of tokenized stocks and Base crypto, review fresh
            quotes, and buy the whole basket into your own wallet in one transaction through
            BasketRouter (EIP-2612 permit or exact allowance, zero router fee).
          </li>
          <li>
            Send, Swap &amp; Launchpad: send ETH or any token on Base to an address or Basename; swap
            any token on Base; launch a coin on Base paired with ETH, Base crypto or supported U.S.
            stocks, with a fixed 1B supply nobody can mint, zero admin and permanently locked
            Uniswap v4 liquidity. Creators can optionally attach a 16-leaf Mini-XMSS / WOTS+
            post-quantum root generated locally in the browser and stored in <code>contractURI()</code>{" "}
            in the same launch transaction.
          </li>
          <li>
            Verify (<code>/verify</code>): inspect any Base link or transaction, verify a
            post-quantum proof with pure <code>keccak256</code> against a token&apos;s on-chain{" "}
            <code>contractURI()</code> (no ECDSA), or sign a new creator statement locally in your
            browser using your saved XMSS backup file.
          </li>
          <li>
            Chat &amp; Agents: type one line in Chat to launch, swap, buy a stock basket, or check a
            token; connect Claude, Codex or the CLI through remote MCP (<code>/api/mcp</code>) with
            WalletConnect signing, or pay per call over x402 (USDC on Base, free discovery at{" "}
            <code>/api/skills</code>) from a server that holds no key.
          </li>
        </ul>
      </DocSection>

      <DocSection index={2} standalone={standalone}>
        <p className="panel__lede">
          In your wallet. This site never holds a key and has no field to type one into: anything
          that moves money is a transaction your own wallet shows you and you sign. Optional
          post-quantum XMSS seeds are generated strictly inside your browser and downloaded as a
          local <code>.json</code> backup.
        </p>
      </DocSection>

      <DocSection index={3} standalone={standalone}>
        <p className="panel__lede">
          Every report names its sources. Balances and contract reads come from {BASE.name} itself;
          the rest from services that index or scan it.
        </p>
        <ul className="notes" aria-label="Sources">
          <li>Base RPC: balances, gas, contract reads, <code>contractURI()</code>, Basenames. The chain, read directly.</li>
          <li>Blockscout: token lists, holders, verified contracts, decoded transactions. An indexer: seconds behind the chain.</li>
          <li>GoPlus Security: the token scan. It does not run every check on every token; the report says which it skipped.</li>
          <li>DexScreener: prices, liquidity and volume from on-chain markets.</li>
          <li>Relay: swap quotes.</li>
          <li>Markets: GeckoTerminal for on-chain charts, Chainlink for tokenized-stock NAV oracles, and Coinbase&apos;s Tokenized Stocks API for which contract is a real stock on Base.</li>
        </ul>
      </DocSection>
    </>
  );
}

export function Docs() {
  return (
    <div className="about docs">
      <SiteHeader current="docs" id="docs-top" navLabel="Docs navigation" desktopLabel="Back to the desktop" brandTo="/about" />
      <main className="docs__main">
        <header className="docs__intro">
          <h1>{BRAND.name} <em>Docs.</em></h1>
          <p>How to use {BRAND.name}’s tools, how post-quantum launch proofs work on Base, and what happens before you sign.</p>
        </header>
        <div className="docs__layout">
          <nav className="docs__toc" aria-label="On this page">
            {sections.map(({ id, title }) => <a href={`#${id}`} key={id}>{title}</a>)}
            <a href="#launchpad-guide">Launchpad guide</a>
            <a href="#post-quantum">Post-quantum spec</a>
            <a href="#threat-model">Threat model &amp; limits</a>
            <a href="#verify-yourself">Verify it yourself</a>
            <a href="#developer-access">Developer access</a>
          </nav>
          <article className="docs__article" aria-label={`${BRAND.name} documentation`}>
            <DocsBody standalone />

            <section id="launchpad-guide" className="docs__section">
              <h2>Launchpad guide</h2>
              <ol className="notes">
                <li>Open Launch on Base and enter the token name and symbol. Choose a quote asset from the options shown in the app (ETH, Base crypto, or 65 supported U.S. stocks).</li>
                <li>Choose a 1% or 3% ongoing trading fee, and review the opening value, pool fee and any optional first buy.</li>
                <li>Optional: open <strong>Advanced: Post-quantum root (optional)</strong> and click <strong>Attach post-quantum root</strong>. Your browser generates a 16-leaf Mini-XMSS / WOTS+ keypair locally, downloads your <code>.json</code> backup file, and embeds the 32-byte <code>pq.root</code> into <code>contractURI()</code>.</li>
                <li>Sign 1 transaction in your wallet. After confirmation, open the coin’s page to inspect its pool, fee route, and on-chain <code>contractURI()</code>. Use Wallet to claim creator fees.</li>
              </ol>
              <p>Launches start with a fixed supply of one billion tokens, zero admin keys, and permanently locked Uniswap v4 liquidity. The v3 opening fee begins at 50% and falls to the selected rate over 15 seconds.</p>
              <p>For standard v3 launches, the creator receives 80% of pool fees. A recorded approved referrer receives 5% from the protocol share, leaving the treasury 15% with a referrer or 20% without one.</p>
              <Link to="/?do=launch">Open Launch in desktop</Link> · <Link to={`${LAUNCHPAD_PATH}/create`}>Standalone Launchpad</Link> · <Link to="/about">See the fee flow</Link>
            </section>

            <section id="post-quantum" className="docs__section">
              <h2>Post-quantum spec</h2>
              <p>
                Accounts on Base are protected by ECDSA signatures on <code>secp256k1</code>. Once a wallet sends a transaction, its public key is visible on-chain. A sufficiently large quantum computer could recover that private key. Hash-based signatures rely only on <code>keccak256</code>, which is not broken by Shor&apos;s algorithm.
              </p>
              <p>
                {BRAND.name} lets any creator anchor a 32-byte Mini-XMSS Merkle root inside the token&apos;s ERC-7572 <code>contractURI()</code> metadata at launch, so authorship and creator statements can be verified in the browser even after ECDSA fails.
              </p>

              <h3>How it fits together</h3>
              <Crt label="Post-quantum launch & verify flow">{PQ_FLOW_DIAGRAM}</Crt>

              <h3>Cryptographic parameters</h3>
              <div className="docs__table-wrap">
                <table className="docs__table">
                  <thead>
                    <tr>
                      <th>Parameter</th>
                      <th>Value</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {PQ_PARAMETERS.map((row) => (
                      <tr key={row.param}>
                        <td>{row.param}</td>
                        <td><code>{row.value}</code></td>
                        <td>{row.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3>What is live vs. planned</h3>
              <div className="docs__table-wrap">
                <table className="docs__table">
                  <thead>
                    <tr>
                      <th>Component</th>
                      <th>Status</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {PQ_STATUS.map((row) => (
                      <tr key={row.component}>
                        <td>{row.component}</td>
                        <td>
                          <span className={`docs__badge docs__badge--${row.status}`}>
                            {row.status === "live" ? "Live on Base" : "Planned"}
                          </span>
                        </td>
                        <td>{row.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section id="threat-model" className="docs__section">
              <h2>Threat model &amp; limits</h2>
              <p>Be exact about what post-quantum launch proofs cover today and what they do not:</p>
              <ul className="notes">
                <li>
                  <strong>What it protects:</strong> creator provenance and signed statements (<code>launch</code>, <code>announcement</code>, <code>migration</code>). Anyone can check that a statement came from the same hash-based root committed at launch, without trusting ECDSA or a central server.
                </li>
                <li>
                  <strong>Wallet balances and fee claims stay ECDSA-protected:</strong> your Base EOA, ERC-20 transfers, swaps, and current fee claims still rely on <code>secp256k1</code> until an on-chain XMSS vault or Base account-level PQ upgrade is used.
                </li>
                <li>
                  <strong>Base consensus and transactions are classical:</strong> block production and transaction signatures on Base use classical cryptography; {BRAND.name} cannot change the underlying chain.
                </li>
                <li>
                  <strong>One-time leaf discipline:</strong> each root has 16 leaves (<code>#0</code> to <code>#15</code>). Never reuse the same leaf index on two different messages, and keep your downloaded <code>.json</code> backup safe. {BRAND.name} never stores or recovers your seed.
                </li>
                <li>
                  <strong>Unaudited contracts:</strong> {BRAND.name} contracts are verified on Sourcify with zero admin and no upgrade path, and have not yet undergone an independent third-party audit.
                </li>
              </ul>
            </section>

            <section id="verify-yourself" className="docs__section">
              <h2>Verify it yourself</h2>
              <p>You do not need to trust a frontend to verify a post-quantum token on Base:</p>
              <ol className="notes">
                <li>
                  <strong>Read the on-chain root:</strong> call <code>contractURI()</code> (selector <code>0xe8a3d485</code>) on the token contract via any Base RPC (<code>https://mainnet.base.org</code>), decode the base64 JSON payload, and read <code>pq.root</code>.
                </li>
                <li>
                  <strong>Sign a statement locally:</strong> open <Link to="/verify">Verify</Link> (also inside the <strong>Agents</strong> folder on the desktop), switch to <strong>Sign PQ statement</strong>, load your local backup <code>.json</code>, choose an unused leaf, and export the signed proof JSON.
                </li>
                <li>
                  <strong>Verify the proof:</strong> paste the token address and proof JSON in <strong>Verify PQ proof</strong> (or run <code>verifyStatement()</code> from <code>src/lib/pqVerify.ts</code>). It hashes the canonical statement with <code>{PQ_DOMAIN_MSG}</code>, walks all {WOTS_CHAINS} WOTS+ chains and {PQ_HEIGHT} Merkle siblings in <code>keccak256</code>, and checks that the recovered root equals the on-chain <code>pq.root</code>.
                </li>
              </ol>
              <Link to="/verify">Open Verify</Link> · <Link to="/?do=launch">Launch with PQ root</Link> · <Link to="/?do=safety">Run Key Check</Link>
            </section>

            <section id="developer-access" className="docs__section">
              <h2>Developer access</h2>
              <p>Use the launchpad index for market data, the skills catalog for HTTP discovery, and the remote or stdio MCP server for agent integrations.</p>
              <Link to="/developers">Open the developer reference</Link>
            </section>
          </article>
        </div>
      </main>
      <SiteFooter navLabel="Docs footer" topId="docs-top" />
    </div>
  );
}
