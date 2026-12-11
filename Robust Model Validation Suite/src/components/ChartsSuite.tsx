import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, BarChart3, GitCompare, TrendingDown } from 'lucide-react';
import type { ExperimentModelResult } from '../ml/types';

interface ChartsSuiteProps {
  models: ExperimentModelResult[];
}

const TOOLTIP_STYLE = {
  backgroundColor: '#0f172a',
  border: '1px solid #334155',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#f1f5f9',
};

const MODEL_COLORS: Record<string, string> = {
  baseline: '#f43f5e',
  dropout: '#6366f1',
  l2: '#f59e0b',
  early_stopping: '#10b981',
  combined: '#06b6d4',
};

function formatLearningCurveData(model: ExperimentModelResult) {
  return model.history.map((h) => ({
    epoch: h.epoch,
    trainLoss: Number(h.trainLoss.toFixed(4)),
    valLoss: Number(h.valLoss.toFixed(4)),
    trainAcc: Number((h.trainAccuracy * 100).toFixed(1)),
    valAcc: Number((h.valAccuracy * 100).toFixed(1)),
    weightL2Norm: Number(h.weightL2Norm.toFixed(2)),
  }));
}

interface CurveCardProps {
  model: ExperimentModelResult;
  metricMode: 'loss' | 'accuracy';
  subtitle: string;
}

const ModelCurveCard: React.FC<CurveCardProps> = ({ model, metricMode, subtitle }) => {
  const data = formatLearningCurveData(model);
  const isLoss = metricMode === 'loss';

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">{model.name}</h3>
          <p className="text-xs text-slate-400">{subtitle}</p>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
          <span className="rounded bg-slate-950 border border-slate-800 px-2 py-0.5 text-slate-300">
            Best Epoch: {model.bestEpoch}
          </span>
          {model.stoppedEarly && (
            <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-emerald-300">
              Stopped @ {model.stoppedEpoch}
            </span>
          )}
        </div>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 14, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
            <XAxis
              dataKey="epoch"
              stroke="#64748b"
              tick={{ fill: '#94a3b8', fontSize: 11 }}
              label={{ value: 'Epoch', position: 'insideBottomRight', offset: -2, fill: '#64748b', fontSize: 10 }}
            />
            <YAxis
              stroke="#64748b"
              tick={{ fill: '#94a3b8', fontSize: 11 }}
              domain={isLoss ? ['auto', 'auto'] : [0, 100]}
              tickFormatter={(v) => (isLoss ? Number(v).toFixed(2) : `${v}%`)}
            />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              formatter={(value: unknown, name: unknown) => [
                isLoss ? Number(value).toFixed(4) : `${Number(value).toFixed(1)}%`,
                String(name),
              ]}
              labelFormatter={(label) => `Epoch ${label}`}
            />
            <Legend wrapperStyle={{ fontSize: '12px' }} />

            {model.id === 'early_stopping' && (
              <ReferenceLine
                x={model.bestEpoch}
                stroke="#10b981"
                strokeDasharray="4 4"
                label={{
                  value: `Best (${model.bestEpoch})`,
                  position: 'top',
                  fill: '#34d399',
                  fontSize: 10,
                }}
              />
            )}

            {model.id === 'baseline' && model.overfitting.divergenceEpoch && (
              <ReferenceLine
                x={model.overfitting.divergenceEpoch}
                stroke="#f43f5e"
                strokeDasharray="4 4"
                label={{
                  value: `Diverge (${model.overfitting.divergenceEpoch})`,
                  position: 'top',
                  fill: '#fb7185',
                  fontSize: 10,
                }}
              />
            )}

            <Line
              type="monotone"
              dataKey={isLoss ? 'trainLoss' : 'trainAcc'}
              name={isLoss ? 'Training Loss' : 'Training Accuracy'}
              stroke="#38bdf8"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
            />
            <Line
              type="monotone"
              dataKey={isLoss ? 'valLoss' : 'valAcc'}
              name={isLoss ? 'Validation Loss' : 'Validation Accuracy'}
              stroke={MODEL_COLORS[model.id] ?? '#f59e0b'}
              strokeWidth={2.2}
              dot={false}
              activeDot={{ r: 4 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export const ChartsSuite: React.FC<ChartsSuiteProps> = ({ models }) => {
  const [curveMetric, setCurveMetric] = useState<'loss' | 'accuracy'>('loss');

  const baseline = models.find((m) => m.id === 'baseline');
  const dropout = models.find((m) => m.id === 'dropout');
  const l2 = models.find((m) => m.id === 'l2');
  const earlyStopping = models.find((m) => m.id === 'early_stopping');
  const combined = models.find((m) => m.id === 'combined');

  // Comparison bar chart data (Test metrics)
  const perfComparisonData = models.map((m) => ({
    name: m.name.replace(' Regularization', '').replace(' (Dropout + L2 + Early Stop)', ' (All)'),
    accuracy: Number((m.testMetrics.accuracy * 100).toFixed(1)),
    precision: Number((m.testMetrics.precision * 100).toFixed(1)),
    recall: Number((m.testMetrics.recall * 100).toFixed(1)),
    f1: Number((m.testMetrics.f1Score * 100).toFixed(1)),
  }));

  // Training vs Validation Accuracy bar chart data
  const trainValAccData = models.map((m) => ({
    name: m.name.replace(' Regularization', '').replace(' (Dropout + L2 + Early Stop)', ' (All)'),
    trainAccuracy: Number((m.trainMetrics.accuracy * 100).toFixed(1)),
    valAccuracy: Number((m.valMetrics.accuracy * 100).toFixed(1)),
    testAccuracy: Number((m.testMetrics.accuracy * 100).toFixed(1)),
  }));

  // Generalization gap comparison data
  const gapComparisonData = models.map((m) => ({
    name: m.name.replace(' Regularization', '').replace(' (Dropout + L2 + Early Stop)', ' (All)'),
    accGapPct: Number((m.overfitting.accuracyGap * 100).toFixed(1)),
    lossGap: Number(m.overfitting.lossGap.toFixed(3)),
    weightNorm: Number(m.finalWeightL2Norm.toFixed(2)),
  }));

  // Combined Validation Loss Overlay across epochs
  const maxEpochs = Math.max(...models.map((m) => m.history.length), 0);
  const overlayValLossData = Array.from({ length: maxEpochs }, (_, idx) => {
    const row: Record<string, number> = { epoch: idx + 1 };
    for (const m of models) {
      if (m.history[idx]) {
        row[m.id] = Number(m.history[idx].valLoss.toFixed(4));
      }
    }
    return row;
  });

  return (
    <div className="space-y-4">
      {/* Section Header + Metric Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-indigo-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Learning Curves &amp; Generalization Visualizations
            </h2>
            <p className="text-xs text-slate-400">
              Compare training vs. validation trajectories, test evaluation metrics, and overfitting gaps.
            </p>
          </div>
        </div>
        <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setCurveMetric('loss')}
            className={`cursor-pointer rounded-md px-3 py-1 font-medium transition-colors ${
              curveMetric === 'loss'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Loss Curves
          </button>
          <button
            type="button"
            onClick={() => setCurveMetric('accuracy')}
            className={`cursor-pointer rounded-md px-3 py-1 font-medium transition-colors ${
              curveMetric === 'accuracy'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Accuracy Curves
          </button>
        </div>
      </div>

      {/* Individual Model Learning Curves (Baseline, Dropout, L2, Early Stopping, Combined) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {baseline && (
          <ModelCurveCard
            model={baseline}
            metricMode={curveMetric}
            subtitle="Unregularized network — observe validation divergence and overfitting onset"
          />
        )}
        {dropout && (
          <ModelCurveCard
            model={dropout}
            metricMode={curveMetric}
            subtitle={`Inverted Dropout (p=${dropout.techniqueConfig.dropoutRate}) — reduces neuron co-adaptation`}
          />
        )}
        {l2 && (
          <ModelCurveCard
            model={l2}
            metricMode={curveMetric}
            subtitle={`L2 Weight Decay (λ=${l2.techniqueConfig.l2Lambda}) — final ||W||₂ = ${l2.finalWeightL2Norm.toFixed(2)}`}
          />
        )}
        {earlyStopping && (
          <ModelCurveCard
            model={earlyStopping}
            metricMode={curveMetric}
            subtitle={`Early Stopping (patience=${earlyStopping.techniqueConfig.patience}) — restores best checkpoint weights`}
          />
        )}
        {combined && (
          <ModelCurveCard
            model={combined}
            metricMode={curveMetric}
            subtitle="Synergistic Dropout + L2 Weight Decay + Early Stopping checkpoint"
          />
        )}
      </div>

      {/* Multi-Model Validation Loss Trajectory Overlay */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center gap-2 mb-3">
          <TrendingDown className="h-4 w-4 text-cyan-400" />
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Validation Loss Trajectory Overlay (All Models)
            </h3>
            <p className="text-xs text-slate-400">
              Direct epoch-by-epoch comparison of generalization loss across regularization strategies
            </p>
          </div>
        </div>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={overlayValLossData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="epoch" stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 11 }} />
              <YAxis
                stroke="#64748b"
                tick={{ fill: '#94a3b8', fontSize: 11 }}
                tickFormatter={(v) => Number(v).toFixed(2)}
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: unknown, name: unknown) => [Number(value).toFixed(4), String(name)]}
                labelFormatter={(label) => `Epoch ${label}`}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              {models.map((m) => (
                <Line
                  key={m.id}
                  type="monotone"
                  dataKey={m.id}
                  name={m.name}
                  stroke={MODEL_COLORS[m.id] ?? '#94a3b8'}
                  strokeWidth={2.2}
                  dot={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Model Comparison Charts Row: Test Performance, Train vs Val Accuracy, Generalization Gap */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* 5. Model Performance Comparison */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-2 mb-3">
            <BarChart3 className="h-4 w-4 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Held-Out Test Performance
              </h3>
              <p className="text-xs text-slate-400">Accuracy, Precision, Recall &amp; F1 (%)</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={perfComparisonData} margin={{ top: 8, right: 8, left: -12, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="name" stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                <YAxis stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 11 }} domain={[0, 100]} />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: unknown) => `${v}%`} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="accuracy" name="Accuracy" fill="#38bdf8" radius={[3, 3, 0, 0]} />
                <Bar dataKey="precision" name="Precision" fill="#6366f1" radius={[3, 3, 0, 0]} />
                <Bar dataKey="recall" name="Recall" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                <Bar dataKey="f1" name="F1-Score" fill="#10b981" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 6. Training vs Validation Accuracy */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-2 mb-3">
            <GitCompare className="h-4 w-4 text-indigo-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Training vs. Validation Accuracy
              </h3>
              <p className="text-xs text-slate-400">Visualizes memorization vs. generalization (%)</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trainValAccData} margin={{ top: 8, right: 8, left: -12, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="name" stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                <YAxis stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 11 }} domain={[0, 100]} />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: unknown) => `${v}%`} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="trainAccuracy" name="Train Acc" fill="#818cf8" radius={[3, 3, 0, 0]} />
                <Bar dataKey="valAccuracy" name="Val Acc" fill="#22d3ee" radius={[3, 3, 0, 0]} />
                <Bar dataKey="testAccuracy" name="Test Acc" fill="#10b981" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 7. Generalization Gap Between Models */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-2 mb-3">
            <Activity className="h-4 w-4 text-rose-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Generalization Gap Comparison
              </h3>
              <p className="text-xs text-slate-400">Lower gap = less overfitting (Train − Val Acc %)</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={gapComparisonData} margin={{ top: 8, right: 8, left: -12, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="name" stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                <YAxis stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <ReferenceLine y={0} stroke="#475569" />
                <Bar dataKey="accGapPct" name="Acc Gap (%)" fill="#f43f5e" radius={[3, 3, 0, 0]} />
                <Bar dataKey="lossGap" name="Loss Gap (×1)" fill="#fb923c" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
};
