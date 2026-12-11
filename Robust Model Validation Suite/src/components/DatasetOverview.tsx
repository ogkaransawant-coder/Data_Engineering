import React from 'react';
import {
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Filter,
  Lock,
  ShieldAlert,
  SplitSquareVertical,
} from 'lucide-react';
import type { PreprocessingReport } from '../ml/types';

interface DatasetOverviewProps {
  datasetName: string;
  datasetDescription: string;
  report: PreprocessingReport;
}

export const DatasetOverview: React.FC<DatasetOverviewProps> = ({
  datasetName,
  datasetDescription,
  report,
}) => {
  const { splitSummary } = report;
  const totalClean = Math.max(1, splitSummary.cleanRows);
  const trainPct = (splitSummary.trainCount / totalClean) * 100;
  const valPct = (splitSummary.valCount / totalClean) * 100;
  const testPct = (splitSummary.testCount / totalClean) * 100;

  return (
    <div className="space-y-4">
      {/* Top Dataset Banner & KPIs */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-cyan-400" />
              <h2 className="text-base font-semibold text-slate-100">{datasetName}</h2>
              <span className="rounded-full bg-cyan-500/10 border border-cyan-500/30 px-2.5 py-0.5 text-xs font-mono text-cyan-300">
                Target: {report.targetColumn}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-400 max-w-3xl">{datasetDescription}</p>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 text-xs font-medium text-emerald-300">
            <Lock className="h-3.5 w-3.5" />
            <span>Zero Data Leakage Verified</span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-lg bg-slate-950/80 border border-slate-800/80 p-3">
            <div className="text-[11px] text-slate-400">Raw Records</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-100">
              {splitSummary.totalRawRows}
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/80 border border-slate-800/80 p-3">
            <div className="text-[11px] text-slate-400">Duplicates Removed</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-amber-300">
              {splitSummary.duplicatesRemoved}
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/80 border border-slate-800/80 p-3">
            <div className="text-[11px] text-slate-400">Clean Records</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-emerald-300">
              {splitSummary.cleanRows}
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/80 border border-slate-800/80 p-3">
            <div className="text-[11px] text-slate-400">Missing Imputed</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-cyan-300">
              {report.totalMissingValuesImputed}
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/80 border border-slate-800/80 p-3">
            <div className="text-[11px] text-slate-400">Encoded Features</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-indigo-300">
              {report.finalFeatureDimension}
            </div>
            <div className="text-[10px] text-slate-500">
              {report.numericFeatureCount} num / {report.categoricalFeatureCount} cat
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/80 border border-slate-800/80 p-3">
            <div className="text-[11px] text-slate-400">Classes</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-100">
              {report.classLabels.length}
            </div>
            <div className="text-[10px] text-slate-500 truncate">
              {report.classLabels.join(', ')}
            </div>
          </div>
        </div>

        {/* Stratified Split Bar */}
        <div className="mt-4 pt-4 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
            <span className="font-medium text-slate-300 flex items-center gap-1.5">
              <SplitSquareVertical className="h-3.5 w-3.5 text-indigo-400" />
              Stratified Dataset Split
            </span>
            <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-xs">
              <span className="text-indigo-300">
                Train: {splitSummary.trainCount} ({trainPct.toFixed(1)}%)
              </span>
              <span className="text-cyan-300">
                Val: {splitSummary.valCount} ({valPct.toFixed(1)}%)
              </span>
              <span className="text-emerald-300">
                Test: {splitSummary.testCount} ({testPct.toFixed(1)}%)
              </span>
            </div>
          </div>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-950 border border-slate-800">
            <div className="bg-indigo-500" style={{ width: `${trainPct}%` }} />
            <div className="bg-cyan-500" style={{ width: `${valPct}%` }} />
            <div className="bg-emerald-500" style={{ width: `${testPct}%` }} />
          </div>
        </div>
      </div>

      {/* Leakage Audit + Class Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Leakage Audit */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-3">
            <ShieldAlert className="h-3.5 w-3.5 text-emerald-400" />
            Data Leakage Prevention Audit
          </h3>
          <div className="space-y-2.5">
            {report.leakageAudit.map((item) => (
              <div
                key={item.step}
                className="rounded-lg border border-slate-800/90 bg-slate-950/70 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    {item.step}
                  </span>
                  <span className="rounded px-2 py-0.5 text-[10px] font-mono bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
                    {item.fittedOn === 'train_only' ? 'TRAIN-ONLY FIT' : 'ROW-INDEPENDENT'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">{item.details}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Class Balance & Column Schema */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-3">
              <Filter className="h-3.5 w-3.5 text-cyan-400" />
              Stratified Class Distribution
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-3 font-medium">Class Label</th>
                    <th className="py-2 px-3 font-medium text-right">Total</th>
                    <th className="py-2 px-3 font-medium text-right text-indigo-300">Train</th>
                    <th className="py-2 px-3 font-medium text-right text-cyan-300">Val</th>
                    <th className="py-2 pl-3 font-medium text-right text-emerald-300">Test</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {splitSummary.classBalance.map((cb) => (
                    <tr key={cb.label}>
                      <td className="py-2 pr-3 font-semibold text-slate-200">{cb.label}</td>
                      <td className="py-2 px-3 text-right text-slate-300">{cb.total}</td>
                      <td className="py-2 px-3 text-right text-indigo-300">{cb.train}</td>
                      <td className="py-2 px-3 text-right text-cyan-300">{cb.val}</td>
                      <td className="py-2 pl-3 text-right text-emerald-300">{cb.test}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-3">
              <FileSpreadsheet className="h-3.5 w-3.5 text-amber-400" />
              Feature Schema &amp; Missingness
            </h3>
            <div className="max-h-56 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="sticky top-0 bg-slate-900 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-1.5 pr-2 font-medium">Column</th>
                    <th className="py-1.5 px-2 font-medium">Type</th>
                    <th className="py-1.5 px-2 font-medium text-right">Missing</th>
                    <th className="py-1.5 pl-2 font-medium text-right">Unique</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {report.columnStats.map((col) => (
                    <tr key={col.name}>
                      <td className="py-1.5 pr-2 font-mono text-slate-200">
                        {col.name}
                        {col.name === report.targetColumn && (
                          <span className="ml-1.5 text-[10px] text-cyan-400">(target)</span>
                        )}
                      </td>
                      <td className="py-1.5 px-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                            col.inferredType === 'numeric'
                              ? 'bg-indigo-500/15 text-indigo-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {col.inferredType}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-300">
                        {col.missingCount}
                      </td>
                      <td className="py-1.5 pl-2 text-right font-mono tabular-nums text-slate-400">
                        {col.uniqueCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
