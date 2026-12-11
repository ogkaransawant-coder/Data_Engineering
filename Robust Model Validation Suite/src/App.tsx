import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BrainCircuit,
  Database,
  LineChart as LineChartIcon,
  Table2,
} from 'lucide-react';
import {
  fetchDatasets,
  inspectUploadedCsv,
  runPreprocessingPreview,
  streamExperiments,
  type DatasetDescriptor,
} from './api/client';
import { ChartsSuite } from './components/ChartsSuite';
import { ConfigPanel } from './components/ConfigPanel';
import { DatasetOverview } from './components/DatasetOverview';
import { EvaluationTable } from './components/EvaluationTable';
import { WorkflowStepper, type LiveTrainingStatus } from './components/WorkflowStepper';
import type {
  ExperimentSuiteResult,
  ModelHyperparams,
  PreprocessingConfig,
  PreprocessingReport,
  RegularizationKind,
} from './ml/types';

type DashboardTab = 'overview' | 'charts' | 'evaluation';

const INITIAL_PREPROCESSING: PreprocessingConfig = {
  targetColumn: 'high_risk',
  trainRatio: 0.6,
  valRatio: 0.2,
  testRatio: 0.2,
  scalerType: 'standard',
  numericImputeStrategy: 'median',
  removeDuplicates: true,
  seed: 42,
};

const INITIAL_HYPERPARAMS: ModelHyperparams = {
  hiddenLayers: [64, 32],
  activation: 'relu',
  learningRate: 0.0025,
  epochs: 80,
  batchSize: 32,
  dropoutRate: 0.35,
  l2Lambda: 0.02,
  patience: 10,
  minDelta: 0.002,
  seed: 42,
};

export function App() {
  const [datasets, setDatasets] = useState<DatasetDescriptor[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [activeDescriptor, setActiveDescriptor] = useState<DatasetDescriptor | null>(null);
  const [uploadedCsvContent, setUploadedCsvContent] = useState<string | undefined>(undefined);

  const [preprocessing, setPreprocessing] = useState<PreprocessingConfig>(INITIAL_PREPROCESSING);
  const [hyperparams, setHyperparams] = useState<ModelHyperparams>(INITIAL_HYPERPARAMS);
  const [selectedExperiments, setSelectedExperiments] = useState<RegularizationKind[]>([
    'baseline',
    'dropout',
    'l2',
    'early_stopping',
  ]);

  const [prepReport, setPrepReport] = useState<PreprocessingReport | null>(null);
  const [suiteResult, setSuiteResult] = useState<ExperimentSuiteResult | null>(null);
  const [activeTab, setActiveTab] = useState<DashboardTab>('charts');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [trainingStatus, setTrainingStatus] = useState<LiveTrainingStatus>({
    isRunning: false,
    stageText: 'Idle',
    completedModelsCount: 0,
    totalSelectedModels: 4,
  });

  const initialAutoRunDone = useRef(false);

  // Load built-in datasets on mount
  useEffect(() => {
    let cancelled = false;
    fetchDatasets()
      .then((list) => {
        if (cancelled || list.length === 0) return;
        setDatasets(list);
        const defaultDs = list.find((d) => d.id === 'clinical_cardio_risk') ?? list[0];
        setSelectedDatasetId(defaultDs.id);
        setActiveDescriptor(defaultDs);
        setPreprocessing((prev) => ({
          ...prev,
          targetColumn: defaultDs.defaultTargetColumn,
        }));
      })
      .catch((err: Error) => {
        if (!cancelled) setErrorMsg(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Recompute preprocessing preview whenever dataset or preprocessing settings change
  useEffect(() => {
    if (!selectedDatasetId || !activeDescriptor) return;
    let cancelled = false;

    runPreprocessingPreview(selectedDatasetId, preprocessing, uploadedCsvContent)
      .then((report) => {
        if (!cancelled) {
          setPrepReport(report);
          setErrorMsg(null);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setErrorMsg(err.message);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDatasetId, activeDescriptor, preprocessing, uploadedCsvContent]);

  const handleSelectDataset = (id: string) => {
    const found = datasets.find((d) => d.id === id);
    if (!found) return;
    setUploadedCsvContent(undefined);
    setSelectedDatasetId(found.id);
    setActiveDescriptor(found);
    setPreprocessing((prev) => ({
      ...prev,
      targetColumn: found.defaultTargetColumn,
    }));
  };

  const handleUploadCsv = async (file: File) => {
    try {
      setErrorMsg(null);
      const text = await file.text();
      const descriptor = await inspectUploadedCsv(text, file.name);
      setUploadedCsvContent(text);
      setSelectedDatasetId('custom_upload');
      setActiveDescriptor(descriptor);
      setPreprocessing((prev) => ({
        ...prev,
        targetColumn: descriptor.defaultTargetColumn,
      }));
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleToggleExperiment = (kind: RegularizationKind) => {
    setSelectedExperiments((prev) =>
      prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind]
    );
  };

  const handleRunExperiments = useCallback(async () => {
    if (!selectedDatasetId || !activeDescriptor || selectedExperiments.length === 0) return;

    setErrorMsg(null);
    setTrainingStatus({
      isRunning: true,
      stageText: 'Initializing leakage-free preprocessing...',
      completedModelsCount: 0,
      totalSelectedModels: selectedExperiments.length,
    });

    try {
      const result = await streamExperiments(
        {
          datasetId: selectedDatasetId,
          datasetName: activeDescriptor.name,
          csvContent: uploadedCsvContent,
          preprocessing,
          hyperparams,
          selectedExperiments,
        },
        (event) => {
          if (event.type === 'stage') {
            setTrainingStatus((prev) => ({
              ...prev,
              stageText: event.stage || prev.stageText,
              activeModelName: event.modelName || prev.activeModelName,
            }));
          } else if (event.type === 'epoch') {
            setTrainingStatus((prev) => ({
              ...prev,
              activeModelName: event.modelName || prev.activeModelName,
              currentEpoch: event.epoch,
              totalEpochs: event.totalEpochs,
              latestTrainLoss: event.metrics?.trainLoss,
              latestValLoss: event.metrics?.valLoss,
              latestValAcc: event.metrics?.valAccuracy,
            }));
          } else if (event.type === 'model_complete') {
            setTrainingStatus((prev) => ({
              ...prev,
              completedModelsCount: prev.completedModelsCount + 1,
            }));
          }
        }
      );

      setSuiteResult(result);
      setPrepReport(result.preprocessingReport);
      setTrainingStatus((prev) => ({
        ...prev,
        isRunning: false,
        stageText: 'Experiment suite completed',
      }));
      if (activeTab === 'overview') {
        setActiveTab('charts');
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
      setTrainingStatus((prev) => ({
        ...prev,
        isRunning: false,
        stageText: 'Error during training',
      }));
    }
  }, [
    selectedDatasetId,
    activeDescriptor,
    selectedExperiments,
    uploadedCsvContent,
    preprocessing,
    hyperparams,
    activeTab,
  ]);

  // Run initial baseline + regularization experiment automatically on first load
  useEffect(() => {
    if (
      !initialAutoRunDone.current &&
      selectedDatasetId &&
      activeDescriptor &&
      prepReport
    ) {
      initialAutoRunDone.current = true;
      void handleRunExperiments();
    }
  }, [selectedDatasetId, activeDescriptor, prepReport, handleRunExperiments]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Header */}
      <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto max-w-[1600px] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600/20 border border-indigo-500/40 text-indigo-400">
              <BrainCircuit className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-white">
                ValiNet Studio
              </h1>
              <p className="text-xs text-slate-400">
                Robust Model Validation Suite &amp; Neural Network Regularization Workbench
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav aria-label="Dashboard sections" className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`cursor-pointer inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === 'overview'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              <span>Data &amp; Leakage Audit</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('charts')}
              className={`cursor-pointer inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === 'charts'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LineChartIcon className="h-3.5 w-3.5" />
              <span>Learning Curves</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('evaluation')}
              className={`cursor-pointer inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === 'evaluation'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>Comparison &amp; Report</span>
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content Shell */}
      <main className="mx-auto max-w-[1600px] px-4 sm:px-6 py-5">
        {errorMsg && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs text-rose-200"
          >
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Configuration Rail */}
          <div className="lg:col-span-3">
            <ConfigPanel
              datasets={datasets}
              selectedDatasetId={selectedDatasetId}
              activeDescriptor={activeDescriptor}
              onSelectDataset={handleSelectDataset}
              onUploadCsv={handleUploadCsv}
              preprocessing={preprocessing}
              onChangePreprocessing={setPreprocessing}
              hyperparams={hyperparams}
              onChangeHyperparams={setHyperparams}
              selectedExperiments={selectedExperiments}
              onToggleExperiment={handleToggleExperiment}
              onRunExperiments={() => void handleRunExperiments()}
              isRunning={trainingStatus.isRunning}
            />
          </div>

          {/* Right Analytical Workbench */}
          <div className="lg:col-span-9 space-y-5">
            <WorkflowStepper
              hasDataset={Boolean(activeDescriptor)}
              hasPreprocessed={Boolean(prepReport)}
              hasResults={Boolean(suiteResult)}
              trainingStatus={trainingStatus}
            />

            {activeTab === 'overview' && prepReport && activeDescriptor && (
              <DatasetOverview
                datasetName={activeDescriptor.name}
                datasetDescription={activeDescriptor.description}
                report={prepReport}
              />
            )}

            {activeTab === 'charts' && suiteResult && (
              <>
                <ChartsSuite models={suiteResult.models} />
                <EvaluationTable suite={suiteResult} />
              </>
            )}

            {activeTab === 'evaluation' && suiteResult && (
              <EvaluationTable suite={suiteResult} />
            )}

            {!suiteResult && activeTab !== 'overview' && prepReport && activeDescriptor && (
              <DatasetOverview
                datasetName={activeDescriptor.name}
                datasetDescription={activeDescriptor.description}
                report={prepReport}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default App;
