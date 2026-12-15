import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from '@utahdts/utah-design-system';
import {
  BACKFILL_SHARES,
  CONFIDENCE,
  CUSTOM_CUTS,
  EVENT_CHANCES,
  PRESETS,
  baseRecord,
  baselineTotal,
  bufferTotal,
  buffers,
  combineLikelihood,
  evaluateWorld,
  exceedance,
  findOption,
  histogram,
  icd,
  icdTerm,
  meta,
  money,
  monteCarlo,
  options,
  pct,
  simulate,
  withheldPrograms,
} from '../../config/usbeRisk';
import { EChart } from '../EChart';

const AGENCIES = [
  { id: 'usbe', label: 'USBE', detail: `${meta.programCount} programs, live`, live: true },
  { id: 'dhhs', label: 'DHHS', detail: 'Data pending' },
  { id: 'dws', label: 'DWS', detail: 'Data pending' },
  { id: 'udot', label: 'UDOT', detail: 'Data pending' },
];

function cssVar(name) {
  const root = document.querySelector('.utah-design-system') ?? document.body;
  return getComputedStyle(root).getPropertyValue(name).trim();
}

function ShareBar({ value, max, tone = 'primary' }) {
  return (
    <span className="dashboard__bar-track">
      <span className={`dashboard__bar-fill scenario-lab__fill--${tone}`} style={{ width: `${Math.max(0.5, (value / max) * 100)}%` }} />
    </span>
  );
}

function OptionGroup({ legend, hint, list, value, onChange, disabled }) {
  return (
    <fieldset className="scenario-lab__group">
      <legend>{legend}</legend>
      {hint && <p className="scenario-lab__hint">{hint}</p>}
      <div className="scenario-lab__options">
        {list.map((option) => (
          <button
            key={option.id}
            type="button"
            className={`button button--primary-color scenario-lab__option${option.id === value ? ' button--solid' : ''}`}
            aria-pressed={option.id === value}
            disabled={disabled?.(option)}
            onClick={() => onChange(option.id)}
          >
            <span className="scenario-lab__option-label">{option.label}</span>
            <span className="scenario-lab__option-detail">{option.detail}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function StepGroup({ legend, hint, steps, value, onChange, format }) {
  return (
    <fieldset className="scenario-lab__group">
      <legend>{legend}</legend>
      {hint && <p className="scenario-lab__hint">{hint}</p>}
      <div className="scenario-lab__options scenario-lab__options--steps">
        {steps.map((step) => (
          <button
            key={step}
            type="button"
            className={`button button--primary-color button--small${step === value ? ' button--solid' : ''}`}
            aria-pressed={step === value}
            onClick={() => onChange(step)}
          >
            {format(step)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function likelihoodText(option) {
  const l = option.likelihood;
  if (!option.stress) return 'No stress picked';
  if (!l) return null;
  if (l.bound) return `At most ${icdTerm(l.hi).toLowerCase()} (no more than ${pct(l.hi)})`;
  if (l.lo === l.hi) return `${icdTerm(l.p)} (${pct(l.p)})`;
  return `${icdTerm(l.p)} (about ${pct(l.p)}, range ${pct(l.lo)}–${pct(l.hi)})`;
}

export function ScenarioLab() {
  const [world, setWorld] = useState({ fed: 'house', timing: 'none', economy: 'base', backfill: 0, customCut: 0.1 });
  const [judgments, setJudgments] = useState({});
  const [pEvent, setPEvent] = useState(monteCarlo.pEvent);
  const [sim, setSim] = useState(null);
  const [colors, setColors] = useState(null);

  const set = (patch) => setWorld((w) => ({ ...w, ...patch }));
  const result = useMemo(() => evaluateWorld(world), [world]);
  const likelihood = useMemo(() => combineLikelihood(world, judgments), [world, judgments]);
  const fed = findOption(options.federal, world.fed);
  const timing = findOption(options.timing, world.timing);
  const economy = findOption(options.economy, world.economy);

  useEffect(() => {
    setColors({
      primary: cssVar('--primary-color'),
      dark: cssVar('--primary-color-dark'),
      light: cssVar('--primary-color-light'),
      gray: cssVar('--gray-color'),
      grid: cssVar('--gray-3-1-contrast'),
    });
  }, []);

  useEffect(() => {
    const id = setTimeout(() => setSim(simulate(pEvent)), 30);
    return () => clearTimeout(id);
  }, [pEvent]);

  const hit = result.rows.filter((r) => r.loss > 0).sort((a, b) => b.loss - a.loss);
  const topHit = hit.slice(0, 7);
  const restHit = hit.slice(7);
  const barMax = Math.max(1, ...topHit.map((r) => r.loss), restHit.reduce((s, r) => s + r.loss, 0));
  const stateClaims = economy.stateVaR + result.stateCost5;
  const reach = (() => {
    let cum = 0;
    for (const b of buffers) {
      cum += b.amount;
      if (stateClaims <= cum) return b.label;
    }
    return null;
  })();
  const scale = Math.max(bufferTotal, stateClaims);
  const exceed = sim && result.federalCut > 0 ? exceedance(sim, result.federalCut) : null;

  const chartOption = useMemo(() => {
    if (!sim || !colors) return null;
    const bins = histogram(sim, result.federalCut);
    const marks = [
      { name: '1-in-20 year', xAxis: sim.var95, lineStyle: { type: 'dashed', color: colors.dark } },
      { name: 'Worst-5% average', xAxis: sim.es95, lineStyle: { type: 'dotted', color: colors.dark } },
    ];
    if (result.federalCut > 0) marks.push({ name: 'This world', xAxis: result.federalCut, lineStyle: { type: 'solid', width: 3, color: colors.dark } });
    // Stack the three labels so nearby lines never print on top of each other
    marks.sort((a, b) => a.xAxis - b.xAxis).forEach((mark, i) => {
      mark.label = { formatter: '{b}', position: 'end', distance: [0, 4 + i * 15], color: colors.dark };
    });
    return {
      animation: false,
      grid: { left: 8, right: 16, top: 64, bottom: 28, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (items) => {
          const b = bins[items[0].dataIndex];
          return `${money(b.from)} to ${money(b.to)}<br/>${(100 * b.count / monteCarlo.sims).toFixed(1)}% of simulated years`;
        },
      },
      xAxis: {
        type: 'value',
        min: bins[0].from,
        max: bins[bins.length - 1].to,
        axisLabel: { formatter: (v) => money(v), color: colors.gray },
        splitLine: { show: false },
      },
      yAxis: { type: 'value', show: false },
      series: [{
        type: 'bar',
        barWidth: '90%',
        data: bins.map((b) => ({
          value: [(b.from + b.to) / 2, b.count],
          itemStyle: { color: (b.from + b.to) / 2 >= sim.var95 ? colors.primary : colors.light, borderRadius: [2, 2, 0, 0] },
        })),
        markLine: {
          symbol: 'none',
          data: marks,
        },
      }],
    };
  }, [sim, colors, result.federalCut]);

  const picks = [
    ['Federal funding', fed],
    ['Federal timing', timing],
    ["Utah's economy", economy],
  ];

  return (
    <main id="main-content" className="dashboard scenario-lab">
      <div className="dashboard__notice">
        <div className="banner__wrapper banner--inline banner--accent-light">
          <div className="banner__message">
            <strong>Prototype.</strong>
            {meta.notice.replace(/^Prototype\.\s*/, '')}
          </div>
        </div>
      </div>

      <div className="dashboard__content">
        <div className="dashboard__intro">
          <div className="dashboard__eyebrow">Federal funds · Scenario lab · Utah State Board of Education</div>
          <h1>What if federal education funding changes?</h1>
          <p>
            Pick the worlds you are worried about. See what Utah schools lose, whether the state could cover it,
            and what the evidence says about how likely that world is.
          </p>
          <p className="scenario-lab__status">{meta.fy27Status}</p>
        </div>

        <div className="scenario-lab__composer">
          <div className="scenario-lab__controls">
            <div role="group" aria-label="Worlds people ask about" className="scenario-lab__presets">
              {PRESETS.map((preset) => (
                <button key={preset.label} type="button" className="button button--secondary-color button--small" onClick={() => set(preset.world)}>
                  {preset.label}
                </button>
              ))}
            </div>
            <OptionGroup
              legend="Agencies"
              hint="Others join as their federal award data comes in."
              list={AGENCIES}
              value="usbe"
              onChange={() => {}}
              disabled={(o) => !o.live}
            />
            <OptionGroup
              legend="Federal funding"
              hint="What Congress or USBE's plan does to each program's award."
              list={options.federal}
              value={world.fed}
              onChange={(id) => set({ fed: id })}
            />
            {world.fed === 'custom' && (
              <StepGroup
                legend="Cut to appropriated programs"
                steps={CUSTOM_CUTS}
                value={world.customCut}
                onChange={(v) => set({ customCut: v })}
                format={(v) => `${Math.round(v * 100)}%`}
              />
            )}
            <OptionGroup
              legend="Federal timing"
              hint="Money held back after July 1, then released. Cash, not a lasting loss."
              list={options.timing}
              value={world.timing}
              onChange={(id) => set({ timing: id })}
            />
            <OptionGroup
              legend="Utah's economy"
              hint="LFA's stress-test scenarios. Drives the state's own budget hole."
              list={options.economy}
              value={world.economy}
              onChange={(id) => set({ economy: id })}
            />
            <StepGroup
              legend="State response"
              hint="Share of the federal cut the Legislature replaces with state money."
              steps={BACKFILL_SHARES}
              value={world.backfill}
              onChange={(v) => set({ backfill: v })}
              format={(v) => `${Math.round(v * 100)}% backfill`}
            />
          </div>

          <div className="card scenario-lab__result" aria-live="polite">
            <div className="scenario-lab__result-label">
              {world.backfill > 0 ? 'Lost to Utah schools each year, after state backfill' : 'Lost to Utah schools each year'}
            </div>
            <div className="scenario-lab__result-value">{money(result.net)}</div>
            <div className="scenario-lab__result-note">
              {result.federalCut > 0
                ? `${money(result.net * 5)} over five years · ${money(result.net / meta.enrollment)} per student · ${pct((100 * result.net) / baselineTotal)} of USBE's federal funds`
                : 'No federal funding loss in this world.'}
            </div>
            {result.net > 0 && (
              <>
                <div className="scenario-lab__split" aria-hidden="true">
                  <span className="scenario-lab__fill--primary" style={{ width: `${(100 * result.netToSchools) / result.net}%` }} />
                  <span className="scenario-lab__fill--secondary" style={{ width: `${(100 * (result.net - result.netToSchools)) / result.net}%` }} />
                </div>
                <div className="scenario-lab__legend">
                  <span><i className="scenario-lab__fill--primary" />Schools and grantees {money(result.netToSchools)}</span>
                  <span><i className="scenario-lab__fill--secondary" />USBE operations {money(result.net - result.netToSchools)}</span>
                </div>
              </>
            )}
            {world.backfill > 0 && result.federalCut > 0 && (
              <p className="scenario-lab__callout">
                The federal cut is {money(result.federalCut)} a year. The state replaces {money(world.backfill * result.federalCut)} of it,
                {' '}{money(result.stateCost5)} over five years.
              </p>
            )}
            {result.weeks > 0 && (
              <p className="scenario-lab__callout scenario-lab__callout--cash">
                Cash held up: {money(result.cash)} for {result.weeks} weeks after July 1 ({withheldPrograms}),
                {' '}{money(result.cashToSchools)} of it owed to districts and grantees. Released later, so not counted as a loss.
              </p>
            )}
            <h3 className="scenario-lab__minor-head">Where the federal cut lands</h3>
            {topHit.length === 0 ? (
              <p className="scenario-lab__hint">Nothing is cut in this world. Pick a federal funding option to see where it lands.</p>
            ) : (
              <table className="table table--lines-x table--full-width table--v-align-center scenario-lab__table-compact">
                <tbody>
                  {topHit.map((r) => (
                    <tr key={r.program.key}>
                      <td className="dashboard__row-label">{r.program.name}</td>
                      <td>
                        <div className="dashboard__bar">
                          <ShareBar value={r.loss} max={barMax} />
                          <span className="dashboard__bar-pct">{r.shock === -1 ? 'Gone' : `${Math.round(r.shock * 100)}%`}</span>
                        </div>
                      </td>
                      <td className="dashboard__amount">{money(r.loss)}</td>
                    </tr>
                  ))}
                  {restHit.length > 0 && (
                    <tr>
                      <td className="dashboard__row-label">{restHit.length} other program{restHit.length > 1 ? 's' : ''}</td>
                      <td>
                        <div className="dashboard__bar">
                          <ShareBar value={restHit.reduce((s, r) => s + r.loss, 0)} max={barMax} />
                        </div>
                      </td>
                      <td className="dashboard__amount">{money(restHit.reduce((s, r) => s + r.loss, 0))}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div>
          <h2>Could the state cover it?</h2>
          <p className="dashboard__subtitle">
            {economy.stateVaR
              ? `LFA's ${economy.label.toLowerCase()} puts ${money(economy.stateVaR)} of state revenue and spending at risk over five years. `
              : "At LFA's baseline the state budget has no stress-test hole of its own. "}
            {result.stateCost5 > 0
              ? `Backfilling ${Math.round(world.backfill * 100)}% of the federal cut adds ${money(result.stateCost5)}, ${pct((100 * result.stateCost5) / buffers[0].amount)} of the reserves LFA rates easy to reach.`
              : result.federalCut > 0
                ? `Replacing the whole federal cut would cost ${money(5 * result.federalCut)} over five years, ${pct((100 * 5 * result.federalCut) / buffers[0].amount)} of the easy-to-reach reserves.`
                : ''}
          </p>
          <div className="table__wrapper table__wrapper--full-width">
            <table className="table table--lines-x table--full-width table--v-align-center">
              <thead>
                <tr>
                  <th scope="col">Over five years</th>
                  <th scope="col" className="dashboard__share-col">Size against all reserves LFA counts</th>
                  <th scope="col" className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="dashboard__row-label">State revenue and spending at risk (LFA)</td>
                  <td><div className="dashboard__bar"><ShareBar value={economy.stateVaR} max={scale} /></div></td>
                  <td className="dashboard__amount">{money(economy.stateVaR)}</td>
                </tr>
                <tr>
                  <td className="dashboard__row-label">Cost of backfilling federal cuts</td>
                  <td><div className="dashboard__bar"><ShareBar value={result.stateCost5} max={scale} tone="secondary" /></div></td>
                  <td className="dashboard__amount">{money(result.stateCost5)}</td>
                </tr>
                {buffers.map((b) => (
                  <tr key={b.label}>
                    <td className="dashboard__row-label">Reserves: {b.label.toLowerCase()} to reach</td>
                    <td><div className="dashboard__bar"><ShareBar value={b.amount} max={scale} tone="gray" /></div></td>
                    <td className="dashboard__amount">{money(b.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {stateClaims > 0 && (
            <div className="dashboard__impact accent-color-light-background">
              Together {money(stateClaims)}:{' '}
              {reach ? <>covered, reaching into <strong>{reach.toLowerCase()}-to-access</strong> reserves.</> : <strong>more than every reserve LFA counts.</strong>}
            </div>
          )}
        </div>

        <div>
          <h2>How likely is this world?</h2>
          <p className="dashboard__subtitle">
            The loss above is conditional: what happens if this world arrives. Each piece shows a likelihood only when
            there is evidence behind it, with its basis and our confidence.
          </p>
          <div className="table__wrapper table__wrapper--full-width">
            <table className="table table--lines-x table--full-width scenario-lab__ledger">
              <thead>
                <tr>
                  <th scope="col">Piece</th>
                  <th scope="col">Your pick</th>
                  <th scope="col">Likelihood</th>
                  <th scope="col">Basis</th>
                  <th scope="col">Confidence</th>
                </tr>
              </thead>
              <tbody>
                {picks.map(([name, option]) => (
                  <tr key={name}>
                    <td className="dashboard__row-label">{name}</td>
                    <td>{option.label}</td>
                    <td>
                      {likelihoodText(option) ?? (
                        <>
                          <strong>No estimate</strong>
                          <label className="scenario-lab__judgment" htmlFor={`judgment-${option.id}`}>
                            Your estimate (%)
                            <input
                              id={`judgment-${option.id}`}
                              type="number"
                              min="0"
                              max="100"
                              inputMode="decimal"
                              value={judgments[option.id] ?? ''}
                              onChange={(e) => setJudgments((j) => ({ ...j, [option.id]: e.target.value }))}
                            />
                            <span className="scenario-lab__hint">labeled as judgment</span>
                          </label>
                        </>
                      )}
                    </td>
                    <td>{option.basis}</td>
                    <td>{option.stress ? (option.likelihood ? CONFIDENCE[option.likelihood.confidence] : 'None') : ''}</td>
                  </tr>
                ))}
                <tr>
                  <td className="dashboard__row-label">State response</td>
                  <td>{Math.round(world.backfill * 100)}% backfill</td>
                  <td>Not a forecast</td>
                  <td>A choice the Legislature makes.</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          <div className="dashboard__impact accent-color-light-background scenario-lab__combined">
            <div className="scenario-lab__result-label">All your picks together</div>
            {likelihood.kind === 'baseline' && <><strong>Baseline world.</strong> Nothing stressed, so there is no likelihood to estimate.</>}
            {likelihood.kind === 'missing' && (
              <><strong>Not estimated.</strong> No evidence-based estimate yet for {likelihood.missing.join(' and ')}. A combined number would rest on nothing for that piece, so we leave it blank. Add your own estimate above; it will be labeled as judgment.</>
            )}
            {likelihood.kind === 'estimate' && (
              <>
                <strong>{likelihood.bound ? `At most ${icdTerm(likelihood.hi).toLowerCase()}` : icdTerm(likelihood.p)}.</strong>{' '}
                {likelihood.bound ? `No more than about ${pct(likelihood.hi)}` : `About ${pct(likelihood.p)}${likelihood.lo !== likelihood.hi ? ` (range ${pct(likelihood.lo)}–${pct(likelihood.hi)})` : ''}`}
                {likelihood.several ? ' if the pieces were independent' : ''}. Confidence: {CONFIDENCE[likelihood.confidence].toLowerCase()}, set by the weakest piece.
                {likelihood.judgment && ' Includes your judgment, not evidence.'}
                {likelihood.several && likelihood.recessionAndCuts && ' Federal aid rose in the 2009 and 2020 recessions, so a recession and federal cuts together are probably less likely than this.'}
              </>
            )}
          </div>
          <div className="scenario-lab__scale" aria-label="Estimative language scale (ICD 203)">
            {icd.slice(1).map(([lo, hi, term]) => {
              const on = likelihood.kind === 'estimate' && icdTerm(likelihood.bound ? likelihood.hi : likelihood.p) === term;
              return (
                <Tag key={term} size="small" className={on ? 'tag--primary-color' : undefined}>
                  {term} {lo}–{Math.min(hi, 99)}%
                </Tag>
              );
            })}
          </div>
        </div>

        <div>
          <h2>Cuts only the House or the President wanted have almost never become law</h2>
          <p className="dashboard__subtitle">
            Every K-12 program line in the Education Department&apos;s budget tables: what the President asked for, what the
            House and Senate wrote, and what Congress finally passed. This is the record behind the federal estimates above.
          </p>
          <div className="table__wrapper table__wrapper--full-width">
            <table className="table table--lines-x table--full-width table--v-align-center">
              <thead>
                <tr>
                  <th scope="col">When…</th>
                  <th scope="col">Outcome counted</th>
                  <th scope="col" className="text-right">Lines</th>
                  <th scope="col" className="text-right">Became law</th>
                  <th scope="col" className="dashboard__share-col">Rate (90% range)</th>
                  <th scope="col">Wording</th>
                </tr>
              </thead>
              <tbody>
                {baseRecord.map((r) => (
                  <tr key={r.when}>
                    <td className="dashboard__row-label">{r.when}</td>
                    <td>{r.outcome}</td>
                    <td className="text-right">{r.n}</td>
                    <td className="text-right">{r.k}</td>
                    <td>
                      <div className="dashboard__bar">
                        <ShareBar value={r.p} max={100} />
                        <span className="dashboard__bar-pct">{pct(r.p)} ({pct(r.lo)}–{pct(r.hi)})</span>
                      </div>
                    </td>
                    <td><strong>{r.term}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="dashboard__footnote">
            Lines in the same year&apos;s bill are decided together, so the ranges understate uncertainty somewhat. Senate
            cuts that stuck were trims to competitive grants and national activities, never to formula grants to states.
            Sources: ED Congressional Action tables FY2018–FY2024, ED budget history FY1981–FY2017, CEF FY2026 final table.
          </p>
        </div>

        <div>
          <div className="dashboard__section-head">
            <div>
              <h2>Where this world sits in a simulated year</h2>
              <p className="dashboard__subtitle">
                {monteCarlo.sims.toLocaleString()} simulated budget years: normal noise plus occasional retrenchment years when
                Congress cuts many programs at once. The chance of a retrenchment year is our judgment, not fitted to data yet.
              </p>
            </div>
            <div role="group" aria-label="Chance of a retrenchment year" className="dashboard__cuts">
              {EVENT_CHANCES.map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`button button--primary-color button--small${p === pEvent ? ' button--solid' : ''}`}
                  aria-pressed={p === pEvent}
                  onClick={() => setPEvent(p)}
                >
                  {Math.round(p * 100)}% a year
                </button>
              ))}
            </div>
          </div>
          <div className="scenario-lab__chart">{chartOption && <EChart option={chartOption} />}</div>
          {sim && (
            <div className="dashboard__stats">
              <div className="card dashboard__stat">
                <div className="dashboard__stat-label">1-in-20 bad year (VaR 95%)</div>
                <div className="dashboard__stat-value">{money(sim.var95)}</div>
              </div>
              <div className="card dashboard__stat">
                <div className="dashboard__stat-label">Average of the worst 1 in 20 (expected shortfall)</div>
                <div className="dashboard__stat-value">{money(sim.es95)}</div>
              </div>
              <div className="card dashboard__stat dashboard__stat--primary">
                <div className="dashboard__stat-label">This world&apos;s federal cut</div>
                <div className="dashboard__stat-value">{money(result.federalCut)}</div>
                <div className="dashboard__stat-note">
                  {exceed === null
                    ? 'No federal cut to place on the curve.'
                    : exceed > 0
                      ? `Matched or beaten in ${pct(100 * exceed)} of simulated years, about 1 in ${Math.max(1, Math.round(1 / exceed)).toLocaleString()}. Illustration, not forecast.`
                      : 'Beyond every simulated year.'}
                </div>
              </div>
            </div>
          )}
        </div>

        <div>
          <h2>Every program in this world</h2>
          <p className="dashboard__subtitle">Each USBE federal program, its {meta.baselineYear} award, and what this world does to it.</p>
          <div className="table__wrapper table__wrapper--full-width">
            <table className="table table--lines-x table--full-width table--v-align-center">
              <thead>
                <tr>
                  <th scope="col">Program</th>
                  <th scope="col">Risk group</th>
                  <th scope="col" className="text-right">{meta.baselineYear} award</th>
                  <th scope="col" className="text-right">Cut</th>
                  <th scope="col" className="text-right">Annual loss</th>
                  <th scope="col">In USBE&apos;s plan</th>
                </tr>
              </thead>
              <tbody>
                {[...result.rows].sort((a, b) => b.loss - a.loss || b.program.award - a.program.award).map((r) => (
                  <tr key={r.program.key}>
                    <td className="dashboard__row-label">{r.program.name}</td>
                    <td>{r.program.tierLabel}</td>
                    <td className="text-right">{money(r.program.award)}</td>
                    <td className="text-right">{r.shock === -1 ? 'Eliminated' : r.shock < 0 ? `${Math.round(r.shock * 100)}%` : '—'}</td>
                    <td className="dashboard__amount">{r.loss > 0 ? money(r.loss) : '—'}</td>
                    <td>{r.program.hasPlan ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="dashboard__caveats">
          <h2>How this works</h2>
          <ul>
            <li>Losses follow LFA&apos;s stress-test convention: scenario minus baseline, cuts last all five years, no policy response unless you add backfill. The baseline is level funding at {meta.baselineYear} awards ({money(baselineTotal)}, {meta.programCount} programs, {meta.enrollment.toLocaleString()} students).</li>
            <li>Federal options use only provisions the bills or USBE&apos;s plan spell out. School-meal reimbursements are mandatory and exempt from sequesters and custom cuts.</li>
            <li>Economy figures are LFA&apos;s five-year General Fund and Income Tax Fund value at risk and the reserves LFA counts as available. They do not change federal amounts.</li>
            <li>Likelihood wording follows the intelligence community&apos;s estimative scale (ICD 203). A combined likelihood appears only when every stressed piece has an estimate, and its confidence is the weakest piece&apos;s.</li>
          </ul>
          <Link to="/about#methodology" className="button button--primary-color button--solid">Read the methodology</Link>
        </div>
      </div>
    </main>
  );
}
