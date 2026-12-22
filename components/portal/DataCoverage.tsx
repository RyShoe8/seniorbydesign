import Link from "next/link";
import type { Coverage, CoverageGap } from "@/lib/portal/coverage";

export type { Coverage };
/** Rounded down, so 100% is only ever shown when nothing is missing. */
const percent = (part: number, total: number) => total ? `${Math.floor((part / total) * 100)}%` : "None yet";

function Gaps({ title, gaps }: { title: string; gaps: CoverageGap[] }) {
  if (!gaps.length) return null;
  return <details className="portal-sync-help">
    <summary>{title} ({gaps.length})</summary>
    <ul>{gaps.map((gap) => <li key={gap.id}><Link href={`/portal/projects/${encodeURIComponent(gap.id)}`}>{gap.name}</Link>: {gap.reason}</li>)}</ul>
  </details>;
}

export default function DataCoverage({ coverage }: { coverage: Coverage }) {
  const { total, hidden, both, sheet, files } = coverage;
  const figure = (covered: number, note = "") => <dd>{percent(covered, total)}<small>{covered} of {total} project{total === 1 ? "" : "s"}{note}</small></dd>;
  return <section className="portal-panel portal-coverage" aria-labelledby="data-coverage-title">
    <h2 id="data-coverage-title">Data coverage</h2>
    <p>How much of the portal is backed by Smartsheet and SharePoint.</p>
    <dl className="portal-project-stats">
      <div><dt>Linked to Smartsheet</dt>{figure(sheet.covered, sheet.quoteOnly ? `, ${sheet.quoteOnly} by quote rows only` : "")}</div>
      <div><dt>Getting SharePoint files</dt>{figure(files.covered, files.empty ? `, ${files.empty} with no files yet` : "")}</div>
      <div><dt>Both</dt>{figure(both)}</div>
    </dl>
    {hidden > 0 && <p className="portal-muted">{hidden} archived project{hidden === 1 ? " is" : "s are"} not counted. Unticking Portal Visible in Smartsheet archives a project.</p>}
    <Gaps title="Not linked to Smartsheet" gaps={sheet.gaps} />
    <Gaps title="Not getting SharePoint files" gaps={files.gaps} />
  </section>;
}
