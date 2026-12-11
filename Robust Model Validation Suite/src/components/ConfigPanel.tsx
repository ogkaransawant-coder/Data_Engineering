import React, { useRef } from 'react';
import {
  Database,
  Play,
  Sliders,
  Sparkles,
  Upload,
  Layers,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import type { DatasetDescriptor } from '../api/client';
import type {
  ActivationType,
  ImputeNumericStrategy,
  ModelHyperparams,
  PreprocessingConfig,
  RegularizationKind,
  ScalerType,
} from '../ml/types';

interface ConfigPanelProps {
  datasets: DatasetDescriptor[];
  selectedDatasetId: string;
  activeDescriptor: DatasetDescriptor | null;
  onSelectDataset: (id: string) => void;
  onUploadCsv: (file: File) => void;
  preprocessing: PreprocessingConfig;
  onChangePreprocessing: (next: PreprocessingConfig) => void;
  hyperparams: ModelHyperparams;
  onChangeHyperparams: (next: ModelHyperparams) => void;
  selectedExperiments: RegularizationKind[];
  onToggleExperiment: (kind: RegularizationKind) => void;
  onRunExperiments: () => void;
  isRunning: boolean;
}

const EXPERIMENT_OPTIONS: {
  id: RegularizationKind;
  label: string;
  badge: string;
  required?: boolean;
}[] = [
  { id: 'baseline', label: 'Baseline MLP (No Reg)', badge: 'Control' },
  { id: 'dropout', label: 'Dropout Layers', badge: 'Masking' },
  { id: 'l2', label: 'L2 Weight Decay', badge: 'Penalty' },
  { id: 'early_stopping', label: 'Early Stopping', badge: 'Checkpoint' },
  { id: 'combined', label: 'Combined (Dropout + L2 + ES)', badge: 'Synergy' },
];

const ARCH_PRESETS: { label: string; layers: number[] }[] = [
  { label: 'Compact [32, 16]', layers: [32, 16] },
  { label: 'Standard [64, 32]', layers: [64, 32] },
  { label: 'Deep [96, 48, 24]', layers: [96, 48, 24] },
  { label: 'Wide [128, 64]', layers: [128, 64] },
];

export const ConfigPanel: React.FC<ConfigPanelProps> = ({
  datasets,
  selectedDatasetId,
  activeDescriptor,
  onSelectDataset,
  onUploadCsv,
  preprocessing,
  onChangePreprocessing,
  hyperparams,
  onChangeHyperparams,
  selectedExperiments,
  onToggleExperiment,
  onRunExperiments,
  isRunning,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadCsv(file);
      e.target.value = '';
    }
  };

  const currentArchKey = JSON.stringify(hyperparams.hiddenLayers);

  return (
    <aside className="space-y-4">
      {/* Primary Run CTA */}
      <button
        type="button"
        onClick={onRunExperiments}
        disabled={isRunning || !activeDescriptor || selectedExperiments.length === 0}
        className="w-full cursor-pointer inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-950/50 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400"
      >
        {isRunning ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Running Validation Suite...</span>
          </>
        ) : (
          <>
            <Play className="h-4 w-4 fill-current" />
            <span>Run Validation & Regularization Suite</span>
          </>
        )}
      </button>

      {/* 1. Dataset Selection & Upload */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
            <Database className="h-3.5 w-3.5 text-cyan-400" />
            Dataset & Split Config
          </h2>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 hover:bg-slate-700 px-2 py-1 text-xs font-medium text-slate-200 transition-colors"
          >
            <Upload className="h-3 w-3" />
            <span>Upload CSV</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileChange}
            className="hidden"
            aria-label="Upload CSV dataset"
          />
        </div>

        <div>
          <label htmlFor="dataset-select" className="block text-xs font-medium text-slate-400 mb-1">
            Provided Dataset
          </label>
          <select
            id="dataset-select"
            value={selectedDatasetId}
            onChange={(e) => onSelectDataset(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            {datasets.map((ds) => (
              <option key={ds.id} value={ds.id}>
                {ds.name} ({ds.rowCount} rows)
              </option>
            ))}
            {selectedDatasetId === 'custom_upload' && activeDescriptor && (
              <option value="custom_upload">
                {activeDescriptor.name} ({activeDescriptor.rowCount} rows)
              </option>
            )}
          </select>
        </div>

        {activeDescriptor && (
          <div>
            <label htmlFor="target-select" className="block text-xs font-medium text-slate-400 mb-1">
              Target Column
            </label>
            <select
              id="target-select"
              value={preprocessing.targetColumn}
              onChange={(e) =>
                onChangePreprocessing({ ...preprocessing, targetColumn: e.target.value })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              {activeDescriptor.headers.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="scaler-select" className="block text-xs font-medium text-slate-400 mb-1">
              Feature Scaler
            </label>
            <select
              id="scaler-select"
              value={preprocessing.scalerType}
              onChange={(e) =>
                onChangePreprocessing({
                  ...preprocessing,
                  scalerType: e.target.value as ScalerType,
                })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="standard">Standard (Z-Score)</option>
              <option value="minmax">MinMax [0, 1]</option>
            </select>
          </div>
          <div>
            <label htmlFor="impute-select" className="block text-xs font-medium text-slate-400 mb-1">
              Numeric Impute
            </label>
            <select
              id="impute-select"
              value={preprocessing.numericImputeStrategy}
              onChange={(e) =>
                onChangePreprocessing({
                  ...preprocessing,
                  numericImputeStrategy: e.target.value as ImputeNumericStrategy,
                })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="median">Median (Train)</option>
              <option value="mean">Mean (Train)</option>
            </select>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-slate-400 font-medium">Split Ratios (Train / Val / Test)</span>
            <span className="font-mono tabular-nums text-cyan-300">
              {Math.round(preprocessing.trainRatio * 100)} / {Math.round(preprocessing.valRatio * 100)} /{' '}
              {Math.round(preprocessing.testRatio * 100)}%
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { label: '60/20/20', t: 0.6, v: 0.2, te: 0.2 },
              { label: '70/15/15', t: 0.7, v: 0.15, te: 0.15 },
              { label: '50/25/25', t: 0.5, v: 0.25, te: 0.25 },
            ].map((preset) => {
              const active =
                Math.abs(preprocessing.trainRatio - preset.t) < 0.01 &&
                Math.abs(preprocessing.valRatio - preset.v) < 0.01;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    onChangePreprocessing({
                      ...preprocessing,
                      trainRatio: preset.t,
                      valRatio: preset.v,
                      testRatio: preset.te,
                    })
                  }
                  className={`cursor-pointer rounded-md py-1 text-xs font-mono border transition-colors ${
                    active
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={preprocessing.removeDuplicates}
            onChange={(e) =>
              onChangePreprocessing({ ...preprocessing, removeDuplicates: e.target.checked })
            }
            className="rounded border-slate-700 bg-slate-950 text-indigo-500 focus:ring-indigo-500"
          />
          <span>Deduplicate exact records before split</span>
        </label>
      </section>

      {/* 2. Regularization Experiments Selector */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          Regularization Experiments
        </h2>
        <div className="space-y-1.5">
          {EXPERIMENT_OPTIONS.map((opt) => {
            const checked = selectedExperiments.includes(opt.id);
            return (
              <label
                key={opt.id}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs cursor-pointer transition-colors ${
                  checked
                    ? 'border-indigo-500/40 bg-indigo-500/10 text-slate-100'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                }`}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleExperiment(opt.id)}
                    className="rounded border-slate-700 bg-slate-950 text-indigo-500 focus:ring-indigo-500"
                  />
                  <span className="font-medium">{opt.label}</span>
                </span>
                <span className="rounded px-1.5 py-0.5 text-[10px] font-mono bg-slate-900 text-slate-400 border border-slate-800">
                  {opt.badge}
                </span>
              </label>
            );
          })}
        </div>
      </section>

      {/* 3. Neural Network Architecture */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
          <Layers className="h-3.5 w-3.5 text-indigo-400" />
          Network Architecture
        </h2>

        <div>
          <label htmlFor="arch-preset" className="block text-xs font-medium text-slate-400 mb-1">
            Hidden Layer Topology
          </label>
          <select
            id="arch-preset"
            value={
              ARCH_PRESETS.some((p) => JSON.stringify(p.layers) === currentArchKey)
                ? currentArchKey
                : 'custom'
            }
            onChange={(e) => {
              if (e.target.value !== 'custom') {
                onChangeHyperparams({
                  ...hyperparams,
                  hiddenLayers: JSON.parse(e.target.value) as number[],
                });
              }
            }}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            {ARCH_PRESETS.map((p) => (
              <option key={p.label} value={JSON.stringify(p.layers)}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="activation-select" className="block text-xs font-medium text-slate-400 mb-1">
              Activation
            </label>
            <select
              id="activation-select"
              value={hyperparams.activation}
              onChange={(e) =>
                onChangeHyperparams({
                  ...hyperparams,
                  activation: e.target.value as ActivationType,
                })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="relu">ReLU</option>
              <option value="leaky_relu">Leaky ReLU</option>
              <option value="tanh">Tanh</option>
            </select>
          </div>
          <div>
            <label htmlFor="batch-select" className="block text-xs font-medium text-slate-400 mb-1">
              Batch Size
            </label>
            <select
              id="batch-select"
              value={hyperparams.batchSize}
              onChange={(e) =>
                onChangeHyperparams({
                  ...hyperparams,
                  batchSize: Number(e.target.value),
                })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value={16}>16</option>
              <option value={32}>32</option>
              <option value={64}>64</option>
            </select>
          </div>
        </div>
      </section>

      {/* 4. Hyperparameter Controls */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
          <Sliders className="h-3.5 w-3.5 text-amber-400" />
          Hyperparameter Controls
        </h2>

        {/* Dropout Rate */}
        <div>
          <div className="flex justify-between text-xs mb-1">
            <label htmlFor="dropout-range" className="text-slate-400 font-medium">
              Dropout Rate
            </label>
            <span className="font-mono tabular-nums text-indigo-300">
              {hyperparams.dropoutRate.toFixed(2)}
            </span>
          </div>
          <input
            id="dropout-range"
            type="range"
            min={0.05}
            max={0.65}
            step={0.05}
            value={hyperparams.dropoutRate}
            onChange={(e) =>
              onChangeHyperparams({ ...hyperparams, dropoutRate: Number(e.target.value) })
            }
            className="w-full accent-indigo-500 cursor-pointer"
          />
        </div>

        {/* L2 Coefficient */}
        <div>
          <div className="flex justify-between text-xs mb-1">
            <label htmlFor="l2-range" className="text-slate-400 font-medium">
              L2 Coefficient (λ)
            </label>
            <span className="font-mono tabular-nums text-amber-300">
              {hyperparams.l2Lambda.toFixed(3)}
            </span>
          </div>
          <input
            id="l2-range"
            type="range"
            min={0.001}
            max={0.08}
            step={0.002}
            value={hyperparams.l2Lambda}
            onChange={(e) =>
              onChangeHyperparams({ ...hyperparams, l2Lambda: Number(e.target.value) })
            }
            className="w-full accent-amber-500 cursor-pointer"
          />
        </div>

        {/* Learning Rate */}
        <div>
          <div className="flex justify-between text-xs mb-1">
            <label htmlFor="lr-range" className="text-slate-400 font-medium">
              Learning Rate (Adam)
            </label>
            <span className="font-mono tabular-nums text-cyan-300">
              {hyperparams.learningRate.toFixed(4)}
            </span>
          </div>
          <input
            id="lr-range"
            type="range"
            min={0.0005}
            max={0.015}
            step={0.0005}
            value={hyperparams.learningRate}
            onChange={(e) =>
              onChangeHyperparams({ ...hyperparams, learningRate: Number(e.target.value) })
            }
            className="w-full accent-cyan-500 cursor-pointer"
          />
        </div>

        {/* Patience */}
        <div>
          <div className="flex justify-between text-xs mb-1">
            <label htmlFor="patience-range" className="text-slate-400 font-medium">
              Early Stopping Patience
            </label>
            <span className="font-mono tabular-nums text-emerald-300">
              {hyperparams.patience} epochs
            </span>
          </div>
          <input
            id="patience-range"
            type="range"
            min={3}
            max={25}
            step={1}
            value={hyperparams.patience}
            onChange={(e) =>
              onChangeHyperparams({ ...hyperparams, patience: Number(e.target.value) })
            }
            className="w-full accent-emerald-500 cursor-pointer"
          />
        </div>

        {/* Epochs & Seed */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <div>
            <label htmlFor="epochs-input" className="block text-xs font-medium text-slate-400 mb-1">
              Max Epochs
            </label>
            <input
              id="epochs-input"
              type="number"
              min={20}
              max={200}
              step={5}
              value={hyperparams.epochs}
              onChange={(e) =>
                onChangeHyperparams({
                  ...hyperparams,
                  epochs: Math.max(20, Math.min(200, Number(e.target.value) || 80)),
                })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="seed-input" className="block text-xs font-medium text-slate-400 mb-1">
              Random Seed
            </label>
            <input
              id="seed-input"
              type="number"
              min={1}
              max={99999}
              value={hyperparams.seed}
              onChange={(e) => {
                const seed = Math.max(1, Number(e.target.value) || 42);
                onChangeHyperparams({ ...hyperparams, seed });
                onChangePreprocessing({ ...preprocessing, seed });
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="rounded-lg bg-slate-950/70 border border-slate-800/80 p-2.5 text-[11px] text-slate-400 flex items-start gap-2">
          <Sparkles className="h-3.5 w-3.5 text-indigo-400 shrink-0 mt-0.5" />
          <span>
            Same seed &amp; train/val/test split are shared across every experiment for an apples-to-apples generalization comparison.
          </span>
        </div>
      </section>
    </aside>
  );
};
