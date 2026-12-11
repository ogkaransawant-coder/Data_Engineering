import React from 'react';
import { CheckCircle2, Circle, Loader2 } from 'lucide-react';

export interface LiveTrainingStatus {
  isRunning: boolean;
  stageText: string;
  activeModelName?: string;
  currentEpoch?: number;
  totalEpochs?: number;
  completedModelsCount: number;
  totalSelectedModels: number;
  latestTrainLoss?: number;
  latestValLoss?: number;
  latestValAcc?: number;
}

interface WorkflowStepperProps {
  hasDataset: boolean;
  hasPreprocessed: boolean;
  hasResults: boolean;
  trainingStatus: LiveTrainingStatus;
}

const STAGES = [
  'Dataset Loading',
  'Preprocessing',
  'Train / Val / Test Split',
  'Baseline Training',
  'Regularization Experiments',
  'Learning Curves',
  'Test Evaluation',
  'Model Comparison',
  'Final Report',
];

export const WorkflowStepper: React.FC<WorkflowStepperProps> = ({
  hasDataset,
  hasPreprocessed,
  hasResults,
  trainingStatus,
}) => {
  const getStageState = (idx: number): 'done' | 'active' | 'pending' => {
    if (hasResults && !trainingStatus.isRunning) return 'done';
    if (trainingStatus.isRunning) {
      if (idx <= 2) return 'done';
      if (idx === 3 || idx === 4) return 'active';
      return 'pending';
    }
    if (idx === 0 && hasDataset) return 'done';
    if ((idx === 1 || idx === 2) && hasPreprocessed) return 'done';
    return 'pending';
  };

  const overallPercent = trainingStatus.isRunning
    ? Math.min(
        98,
        Math.round(
          ((trainingStatus.completedModelsCount +
            (trainingStatus.currentEpoch && trainingStatus.totalEpochs
              ? trainingStatus.currentEpoch / trainingStatus.totalEpochs
              : 0)) /
            Math.max(1, trainingStatus.totalSelectedModels)) *
            100
        )
      )
    : hasResults
    ? 100
    : 0;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          ML Validation Pipeline Workflow
        </span>
        {trainingStatus.isRunning ? (
          <div className="flex items-center gap-2 text-xs text-indigo-300 font-medium">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
            <span>{trainingStatus.stageText}</span>
            {trainingStatus.currentEpoch !== undefined && trainingStatus.totalEpochs !== undefined && (
              <span className="font-mono tabular-nums text-slate-300">
                Epoch {trainingStatus.currentEpoch}/{trainingStatus.totalEpochs}
              </span>
            )}
          </div>
        ) : hasResults ? (
          <span className="text-xs font-medium text-emerald-400">
            All 9 workflow stages completed
          </span>
        ) : (
          <span className="text-xs text-slate-400">
            Configure parameters and run suite to execute pipeline
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {STAGES.map((label, idx) => {
          const state = getStageState(idx);
          return (
            <div key={label} className="flex items-center gap-1.5">
              <div
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium border ${
                  state === 'done'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : state === 'active'
                    ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                    : 'border-slate-800 bg-slate-950/60 text-slate-500'
                }`}
              >
                {state === 'done' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                ) : state === 'active' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400 shrink-0" />
                ) : (
                  <Circle className="h-3 w-3 text-slate-600 shrink-0" />
                )}
                <span>{label}</span>
              </div>
              {idx < STAGES.length - 1 && (
                <span className="text-slate-700 text-xs select-none" aria-hidden="true">
                  →
                </span>
              )}
            </div>
          );
        })}
      </div>

      {(trainingStatus.isRunning || hasResults) && (
        <div className="mt-3 pt-3 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1.5">
            <span className="text-slate-300 font-medium">
              {trainingStatus.isRunning
                ? `Training ${trainingStatus.activeModelName ?? 'Model'} (${trainingStatus.completedModelsCount}/${trainingStatus.totalSelectedModels} models finished)`
                : 'Experiment Suite Training Progress'}
            </span>
            <div className="flex items-center gap-4 font-mono tabular-nums text-slate-400">
              {trainingStatus.latestTrainLoss !== undefined && (
                <span>
                  Train Loss: <strong className="text-slate-200">{trainingStatus.latestTrainLoss.toFixed(4)}</strong>
                </span>
              )}
              {trainingStatus.latestValLoss !== undefined && (
                <span>
                  Val Loss: <strong className="text-cyan-300">{trainingStatus.latestValLoss.toFixed(4)}</strong>
                </span>
              )}
              {trainingStatus.latestValAcc !== undefined && (
                <span>
                  Val Acc: <strong className="text-emerald-300">{(trainingStatus.latestValAcc * 100).toFixed(1)}%</strong>
                </span>
              )}
              <span className="text-indigo-300 font-semibold">{overallPercent}%</span>
            </div>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-950 overflow-hidden border border-slate-800">
            <div
              className={`h-full transition-all duration-150 ${
                trainingStatus.isRunning
                  ? 'bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400'
                  : 'bg-emerald-500'
              }`}
              style={{ width: `${overallPercent}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
