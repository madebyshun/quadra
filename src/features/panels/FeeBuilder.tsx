import { BRAND } from "@/brand";
import "./FeeBuilder.css";
import { feePercent } from "@/config/launchpad";
import { creatorBps, draftOf, FEE_CHOICES, ofWholeFee, PRESETS, type Draft } from "@/lib/feeBuilder";

const WINDOWS = [0, 15, 30, 60, 120] as const;
const LIMITS = [0, 50, 100, 200] as const;
const LIMIT_MINUTES = [1, 5, 15, 60] as const;

/**
 * Launchpad v4's fee builder: a preset, then every term and route the contract takes. Nothing here can
 * be changed after the launch, and the window says so. Controlled: the launch window keeps the draft and
 * turns it into the call with `choiceOf`, so what is shown is what gets checked and signed.
 */
export function FeeBuilder({ draft, onChange }: { readonly draft: Draft; readonly onChange: (d: Draft) => void }) {
  const t = draft.terms;
  const custom = (d: Partial<Draft>) => onChange({ ...draft, ...d, preset: "custom" });
  const terms = (d: Partial<Draft["terms"]>) => custom({ terms: { ...t, ...d } });
  const creatorPct = 100 - draft.burnPct - draft.rewardsPct - draft.walletPct;
  const pctSelect = (label: string, value: number, set: (n: number) => void) => (
    <span className="feebuilder__slide">
      <input type="range" min={0} max={100} step={5} aria-label={label} value={value} onChange={(e) => set(Number(e.target.value))} />
      <output className="mono">{value}%</output>
    </span>
  );
  const summary = [
    feePercent(t.fee),
    t.window > 0 ? `opening ${t.window} s` : null,
    t.tieredSells ? "sell tiers" : null,
    t.limitBps > 0 ? `limit ${t.limitBps / 100}%` : null,
    draft.burnPct > 0 ? `burn ${ofWholeFee(draft.burnPct * 100)}` : null,
    draft.rewardsPct > 0 ? `rewards ${ofWholeFee(draft.rewardsPct * 100)}` : null,
    draft.walletPct > 0 ? `wallet ${ofWholeFee(draft.walletPct * 100)}` : null,
    creatorPct >= 0 ? `you ${ofWholeFee(creatorPct * 100)}` : "over 100%",
  ].filter((x): x is string => x !== null);

  return (
    <details className="feebuilder" open>
      <summary aria-label="Fee builder summary">
        <span className="feebuilder__title">fee builder</span> <span className="dim mono">{summary.join(" · ")}</span>
      </summary>
      <fieldset className="feebuilder__body" aria-label="Fee builder">
      <div className="group__row" role="group" aria-label="Preset">
        <span>Preset</span>
        <span className="row">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className="chip chip--mode" aria-pressed={draft.preset === p.id} title={p.blurb} onClick={() => onChange(draftOf(p.id))}>
              {p.label}
            </button>
          ))}
        </span>
      </div>
      <p className="dim feebuilder__blurb">{draft.preset === "custom" ? "your own terms." : PRESETS.find((p) => p.id === draft.preset)!.blurb}</p>

      <label className="group__row">
        <span>Fee</span>
        <select
          className="field field--short"
          aria-label="Fee"
          value={t.fee}
          onChange={(e) => {
            const fee = Number(e.target.value);
            // the opening may never sit below the fee: lift it with the fee when it would
            terms({ fee, openingFee: t.window === 0 ? fee : Math.max(t.openingFee, fee) });
          }}
        >
          {FEE_CHOICES.map((f) => (
            <option key={f} value={f}>
              {feePercent(f)}
            </option>
          ))}
        </select>
        <span className="unit">a trade</span>
      </label>

      <label className="group__row">
        <span>Opening</span>
        <select
          className="field field--short"
          aria-label="Opening"
          value={t.window}
          onChange={(e) => {
            const window = Number(e.target.value);
            terms(window === 0 ? { window, openingFee: t.fee } : { window, openingFee: t.window === 0 ? 500_000 : t.openingFee });
          }}
        >
          {WINDOWS.map((w) => (
            <option key={w} value={w}>
              {w === 0 ? "off" : `50% over ${w} s`}
            </option>
          ))}
        </select>
        <span className="unit">anti-snipe</span>
      </label>

      <label className="group__row">
        <span>Sell tiers</span>
        <input type="checkbox" aria-label="Sell tiers" checked={t.tieredSells} onChange={(e) => terms({ tieredSells: e.target.checked })} />
        <span className="unit">{t.tieredSells ? `${feePercent(t.fee * 2)} above 0.5%, ${feePercent(t.fee * 3)} above 1% of supply` : "every sell pays the fee"}</span>
      </label>

      <div className="group__row" role="group" aria-label="Buy limit">
        <span>Buy limit</span>
        <select
          className="field field--short"
          aria-label="Buy limit"
          value={t.limitBps}
          onChange={(e) => {
            const limitBps = Number(e.target.value);
            terms({ limitBps, limitSecs: limitBps === 0 ? 0 : t.limitSecs || 300 });
          }}
        >
          {LIMITS.map((l) => (
            <option key={l} value={l}>
              {l === 0 ? "off" : `${l / 100}% of supply`}
            </option>
          ))}
        </select>
        {t.limitBps === 0 ? null : (
          <select className="field field--short" aria-label="Buy limit lasts" value={t.limitSecs / 60} onChange={(e) => terms({ limitSecs: Number(e.target.value) * 60 })}>
            {LIMIT_MINUTES.map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        )}
      </div>

      <p className="dim feebuilder__head">where your 80% goes</p>
      <div className="group__row">
        <span>Burn</span>
        {pctSelect("Burn share", draft.burnPct, (n) => custom({ burnPct: n }))}
        <span className="unit">bought back and sent to 0x…dEaD</span>
      </div>
      <div className="group__row">
        <span>Rewards</span>
        {pctSelect("Rewards share", draft.rewardsPct, (n) => custom({ rewardsPct: n }))}
        {draft.rewardsPct === 0 ? null : (
          <input className="field" aria-label="Rewards address" placeholder="0x… a staking contract or vault" value={draft.rewardsText} onChange={(e) => custom({ rewardsText: e.target.value })} />
        )}
      </div>
      <div className="group__row">
        <span>Wallet</span>
        {pctSelect("Wallet share", draft.walletPct, (n) => custom({ walletPct: n }))}
        {draft.walletPct === 0 ? null : (
          <input className="field" aria-label="Wallet address" placeholder="0x… a team or partner wallet" value={draft.walletText} onChange={(e) => custom({ walletText: e.target.value })} />
        )}
      </div>

      <div className="feebuilder__bar" aria-label="Split of every fee">
        <span style={{ flexGrow: 20 }} title="protocol 20%" className="feebuilder__seg feebuilder__seg--protocol">
          protocol 20%
        </span>
        {[
          ["burn", draft.burnPct],
          ["rewards", draft.rewardsPct],
          ["wallet", draft.walletPct],
          ["you", creatorPct],
        ]
          .filter(([, p]) => (p as number) > 0)
          .map(([name, p]) => (
            <span key={name as string} title={`${name as string} ${ofWholeFee((p as number) * 100)}`} style={{ flexGrow: ((p as number) * 80) / 100 }} className={`feebuilder__seg feebuilder__seg--${name as string}`}>
              {name} {ofWholeFee((p as number) * 100)}
            </span>
          ))}
      </div>
      {creatorPct < 0 ? <p className="crt__red">the shares add up to more than 100% of your side</p> : null}
      <p className="dim">
        frozen at launch: no one, not you and not {BRAND.name}, can change the fee, the opening, the tiers, the limit or the routes later. you keep{" "}
        {ofWholeFee(Math.max(0, creatorBps({ burnBps: draft.burnPct * 100, rewardsBps: draft.rewardsPct * 100, walletBps: draft.walletPct * 100, rewards: null, wallet: null })))} of every fee.
      </p>
      </fieldset>
    </details>
  );
}
