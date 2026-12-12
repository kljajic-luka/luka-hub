import { useEffect, useState } from "react";
import { fetchBackgroundSpend, type BackgroundSpendRow } from "../api.ts";
import { formatTokensShort } from "../utils/cacheState.ts";
import { formatModelBadge, getAgentVisual } from "../utils/format.ts";

/** What the hub's own calls are for, in Luka's words (agents plan, slice c). */
const KIND_LABEL: Record<string, string> = {
  side_question: "Side question",
  narrator: "Narration",
  summary: "Run summary",
  naming: "Thread names",
  retro: "Retro",
  tidy: "Tidy up",
  persona: "Persona",
  probe: "Usage check",
  auto_run: "Auto run",
  kickoff: "Window kickoff",
  distill: "Distill",
  capture: "Capture",
  handoff: "Handoff",
  plan: "Plan",
  other: "Other"
};

/** The hub's own model calls today, by engine and kind. One table, read when Usage opens. */
export function BackgroundSpend() {
  const [rows, setRows] = useState<BackgroundSpendRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    fetchBackgroundSpend().then(
      (next) => !gone && setRows(next),
      () => !gone && setFailed(true)
    );
    return () => {
      gone = true;
    };
  }, []);

  return (
    <section className="px-3 py-2.5" aria-label="The hub's own calls today">
      <div className="text-ui font-medium text-fg">The hub's own calls today</div>
      {failed ? (
        <p className="mt-1 text-caption text-fg-3">Could not load the calls. Open Usage again to retry.</p>
      ) : !rows ? (
        <p className="mt-1 text-caption text-fg-3">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="mt-1 text-caption text-fg-3">None yet. Side questions, names, summaries and auto runs count here.</p>
      ) : (
        <>
          <table className="mt-1.5 w-full text-caption">
            <thead>
              <tr className="text-left text-fg-3">
                <th scope="col" className="py-1 pr-2 font-normal">Engine</th>
                <th scope="col" className="py-1 pr-2 font-normal">Kind</th>
                <th scope="col" className="py-1 pl-2 text-right font-normal">Calls</th>
                <th scope="col" className="py-1 pl-2 text-right font-normal">Tokens</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.agent} ${row.kind}`} className="border-t border-hairline align-top text-fg-2">
                  <td className="py-1.5 pr-2">{getAgentVisual(row.agent).shortName}</td>
                  <td className="py-1.5 pr-2">
                    {KIND_LABEL[row.kind] ?? row.kind}
                    {row.models.length > 0 && (
                      <span className="block text-fg-3">{row.models.map((m) => formatModelBadge(m)).join(", ")}</span>
                    )}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{row.calls}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {row.tokens === null ? <span className="text-fg-3">not measured</span> : formatTokensShort(row.tokens)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-caption leading-snug text-fg-3">Tokens leave out what came from the cache.</p>
        </>
      )}
    </section>
  );
}
