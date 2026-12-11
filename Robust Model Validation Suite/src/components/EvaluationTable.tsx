import React, { useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Gauge,
  Grid3X3,
} from 'lucide-react';
import type {
  ExperimentModelResult,
  ExperimentSuiteResult,
  OverfittingSeverity,
} from '../ml/types';
import {
  downloadComparisonCsv,
  downloadJsonResults,
  downloadMarkdownReport,
} from '../utils/exporters';

interface EvaluationTableProps {
  suite: ExperimentSuiteResult;
}

function getSeverityBadgeStyle(severity: OverfittingSeverity): string {
  switch (severity) {
    case 'Well-Generalized':
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
    case 'Mild Overfitting':
      return 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300';
    case 'Moderate Overfitting':
      return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
    case 'Severe Overfitting':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
    case 'Underfitting':
      return 'border-slate-500/40 bg-slate-500/15 text-slate-300';
  }
}

export const EvaluationTable: React.FC<EvaluationTableProps> = ({ suite }) => {
  const { bestModel, models, preprocessingReport } = suite;
  const [selectedConfusionId, setSelectedConfusionId] = useState<string>(bestModel.modelId);

  const inspectedModel: ExperimentModelResult =
    models.find((m) => m.id === selectedConfusionId) ?? models[0];

  return (
    <div className="space-y-4">
      {/* Best Model Banner + Export Controls */}
      <div className="rounded-xl border border-emerald-500/35 bg-gradient-to-br from-emerald-950/40 via-slate-900 to-slate-900 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-xs font-semibold text-emerald-300">
              <Award className="h-3.5 w-3.5" />
              <span>Best Performing Model (Selected by Validation Performance)</span>
            </div>
            <h2 className="text-xl font-bold text-white">{bestModel.modelName}</h2>
            <p className="text-xs text-slate-300 leading-relaxed">{bestModel.rationale}</p>
            <div className="text-[11px] text-slate-400">
              Criterion: <span className="text-slate-200 font-medium">{bestModel.selectionCriterion}</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row flex-wrap gap-2">
            <button
              type="button"
              onClick={() => downloadMarkdownReport(suite)}
              className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-semibold text-white transition-colors"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Download Report (.md)</span>
            </button>
            <button
              type="button"
              onClick={() => downloadComparisonCsv(suite)}
              className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-medium text-slate-100 transition-colors"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-cyan-400" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => downloadJsonResults(suite)}
              className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-medium text-slate-100 transition-colors"
            >
              <FileCode2 className="h-3.5 w-3.5 text-indigo-400" />
              <span>Export JSON</span>
            </button>
          </div>
        </div>

        {/* Winner Quick Metrics */}
        <div className="mt-4 pt-4 border-t border-emerald-500/20 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">Validation Loss</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-300">
              {bestModel.valLoss.toFixed(4)}
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">Validation Acc</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-cyan-300">
              {(bestModel.valAccuracy * 100).toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">Held-Out Test Acc</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-white">
              {(bestModel.testAccuracy * 100).toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">Held-Out Test F1</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-indigo-300">
              {(bestModel.testF1Score * 100).toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">Generalization Gap</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-amber-300">
              {(bestModel.accuracyGap * 100).toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-3">
            <div className="text-[11px] text-slate-400">Val Loss vs Baseline</div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-300">
              {bestModel.improvementOverBaselineValLoss !== null
                ? `${bestModel.improvementOverBaselineValLoss >= 0 ? '-' : '+'}${Math.abs(
                    bestModel.improvementOverBaselineValLoss
                  ).toFixed(4)}`
                : 'N/A'}
            </div>
          </div>
        </div>
      </div>

      {/* Model Comparison Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-cyan-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Model Performance &amp; Generalization Comparison Table
              </h3>
              <p className="text-xs text-slate-400">
                All models evaluated on the identical held-out test set ({preprocessingReport.splitSummary.testCount} samples).
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
            <Download className="h-3 w-3" />
            Run ID: <code className="text-slate-300">{suite.runId}</code>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 pr-3 font-semibold">Model</th>
                <th className="py-2.5 px-2 font-semibold text-right">Epochs</th>
                <th className="py-2.5 px-2 font-semibold text-right">Train Acc</th>
                <th className="py-2.5 px-2 font-semibold text-right">Val Acc</th>
                <th className="py-2.5 px-2 font-semibold text-right">Test Acc</th>
                <th className="py-2.5 px-2 font-semibold text-right">Test Prec</th>
                <th className="py-2.5 px-2 font-semibold text-right">Test Recall</th>
                <th className="py-2.5 px-2 font-semibold text-right">Test F1</th>
                <th className="py-2.5 px-2 font-semibold text-right">Val Loss</th>
                <th className="py-2.5 px-2 font-semibold text-right">Test Loss</th>
                <th className="py-2.5 px-2 font-semibold text-right">Acc Gap</th>
                <th className="py-2.5 px-2 font-semibold text-right">||W||₂</th>
                <th className="py-2.5 pl-3 font-semibold">Overfitting Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {models.map((m) => {
                const isWinner = m.id === bestModel.modelId;
                return (
                  <tr
                    key={m.id}
                    className={`transition-colors ${
                      isWinner ? 'bg-emerald-500/5 hover:bg-emerald-500/10' : 'hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-2.5 pr-3 font-medium text-slate-100 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        {isWinner && <Award className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
                        <span>{m.name}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-300">
                      {m.totalEpochsRun}
                      {m.stoppedEarly && (
                        <span className="ml-1 text-[10px] text-emerald-400">
                          (best {m.bestEpoch})
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-indigo-300">
                      {(m.trainMetrics.accuracy * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-cyan-300">
                      {(m.valMetrics.accuracy * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-white">
                      {(m.testMetrics.accuracy * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-300">
                      {(m.testMetrics.precision * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-300">
                      {(m.testMetrics.recall * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-emerald-300">
                      {(m.testMetrics.f1Score * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-cyan-200">
                      {m.valMetrics.loss.toFixed(4)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-300">
                      {m.testMetrics.loss.toFixed(4)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-amber-300">
                      {(m.overfitting.accuracyGap * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-400">
                      {m.finalWeightL2Norm.toFixed(2)}
                    </td>
                    <td className="py-2.5 pl-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${getSeverityBadgeStyle(
                          m.overfitting.severity
                        )}`}
                      >
                        {m.overfitting.severity}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Overfitting Diagnostics + Confusion Matrix Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Overfitting Detection Indicators */}
        <div className="lg:col-span-2 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-3">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
            Overfitting Detection Indicators &amp; Diagnostics
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {models.map((m) => {
              const isHealthy =
                m.overfitting.severity === 'Well-Generalized' ||
                m.overfitting.severity === 'Mild Overfitting';
              return (
                <div
                  key={m.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                      {isHealthy ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                      )}
                      {m.name}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-medium border ${getSeverityBadgeStyle(
                        m.overfitting.severity
                      )}`}
                    >
                      {m.overfitting.severity}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{m.overfitting.diagnosis}</p>
                  <div className="flex flex-wrap gap-3 pt-1 text-[11px] font-mono tabular-nums text-slate-400">
                    <span>
                      Acc Gap: <strong className="text-slate-200">{(m.overfitting.accuracyGap * 100).toFixed(1)}%</strong>
                    </span>
                    <span>
                      Loss Gap: <strong className="text-slate-200">{m.overfitting.lossGap >= 0 ? '+' : ''}{m.overfitting.lossGap.toFixed(3)}</strong>
                    </span>
                    <span>
                      Time: <strong className="text-slate-200">{m.trainingTimeMs}ms</strong>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Test Confusion Matrix Inspector */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <Grid3X3 className="h-3.5 w-3.5 text-indigo-400" />
              Test Confusion Matrix
            </h3>
            <select
              aria-label="Select model for confusion matrix"
              value={inspectedModel.id}
              onChange={(e) => setSelectedConfusionId(e.target.value)}
              className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-center border-collapse">
              <thead>
                <tr>
                  <th className="p-2 text-[10px] text-slate-500 text-left">Actual \ Pred</th>
                  {preprocessingReport.classLabels.map((lbl) => (
                    <th key={lbl} className="p-2 font-mono text-slate-300 border-b border-slate-800">
                      {lbl}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {inspectedModel.testMetrics.confusionMatrix.map((row, rIdx) => (
                  <tr key={preprocessingReport.classLabels[rIdx] ?? rIdx}>
                    <th className="p-2 text-left font-mono text-slate-300 border-r border-slate-800">
                      {preprocessingReport.classLabels[rIdx] ?? rIdx}
                    </th>
                    {row.map((val, cIdx) => {
                      const isDiag = rIdx === cIdx;
                      return (
                        <td
                          key={cIdx}
                          className={`p-3 font-mono tabular-nums font-semibold border border-slate-800/80 ${
                            isDiag
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : val > 0
                              ? 'bg-rose-500/10 text-rose-300'
                              : 'bg-slate-950/60 text-slate-500'
                          }`}
                        >
                          {val}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
              <div className="text-[11px] text-slate-400">Test Accuracy</div>
              <div className="font-mono tabular-nums font-semibold text-white">
                {(inspectedModel.testMetrics.accuracy * 100).toFixed(1)}%
              </div>
            </div>
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
              <div className="text-[11px] text-slate-400">Test F1-Score</div>
              <div className="font-mono tabular-nums font-semibold text-emerald-300">
                {(inspectedModel.testMetrics.f1Score * 100).toFixed(1)}%
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
