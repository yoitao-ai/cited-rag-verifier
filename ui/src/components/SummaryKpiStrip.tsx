import type { VerificationReport } from '../types';
import { PassPill } from './Pills';

function Kpi({ label, value, alert }: { readonly label: string; readonly value: number; readonly alert: boolean }) {
  return (
    <div className={`border-t-4 bg-white px-4 py-3 ${alert ? 'border-red-700' : 'border-rule'}`}>
      <p className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className={`font-serif text-3xl font-semibold tabular-nums ${alert ? 'text-red-800' : ''}`}>{value}</p>
    </div>
  );
}

export function SummaryKpiStrip({ report }: { readonly report: VerificationReport }) {
  return (
    <section aria-label="Scenario summary" className="grid grid-cols-2 gap-px border border-rule bg-rule sm:grid-cols-4">
      <div className="border-t-4 border-emerald-700 bg-white px-4 py-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted">Verified</p>
        <p className="font-serif text-3xl font-semibold tabular-nums text-emerald-800">{report.verifiedCount}</p>
      </div>
      <Kpi label="Citation Issues" value={report.issueCount} alert={report.issueCount > 0} />
      <Kpi label="Unsourced Claims" value={report.unsourcedClaimCount} alert={report.unsourcedClaimCount > 0} />
      <div className={`border-t-4 bg-white px-4 py-3 ${report.pass ? 'border-emerald-700' : 'border-red-700'}`}>
        <p className="text-xs font-semibold uppercase tracking-wider text-muted">Overall</p>
        <p className="pt-2">
          <PassPill pass={report.pass} />
        </p>
      </div>
    </section>
  );
}
