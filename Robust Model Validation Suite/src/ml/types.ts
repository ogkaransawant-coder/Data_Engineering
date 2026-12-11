export type ScalerType = 'standard' | 'minmax';
export type ImputeNumericStrategy = 'median' | 'mean';
export type ActivationType = 'relu' | 'tanh' | 'leaky_relu';
export type RegularizationKind = 'baseline' | 'dropout' | 'l2' | 'early_stopping' | 'combined';

export interface RawDataset {
  id: string;
  name: string;
  description: string;
  targetColumn: string;
  headers: string[];
  rows: Record<string, string>[];
}

export interface ColumnStats {
  name: string;
  inferredType: 'numeric' | 'categorical';
  missingCount: number;
  uniqueCount: number;
  sampleValues: string[];
}

export interface SplitSummary {
  totalRawRows: number;
  duplicatesRemoved: number;
  cleanRows: number;
  trainCount: number;
  valCount: number;
  testCount: number;
  trainRatio: number;
  valRatio: number;
  testRatio: number;
  classBalance: {
    label: string;
    total: number;
    train: number;
    val: number;
    test: number;
  }[];
}

export interface PreprocessingConfig {
  targetColumn: string;
  trainRatio: number;
  valRatio: number;
  testRatio: number;
  scalerType: ScalerType;
  numericImputeStrategy: ImputeNumericStrategy;
  removeDuplicates: boolean;
  seed: number;
}

export interface LeakageAuditItem {
  step: string;
  fittedOn: 'train_only' | 'before_split_row_independent';
  details: string;
  verified: boolean;
}

export interface PreprocessingReport {
  targetColumn: string;
  classLabels: string[];
  columnStats: ColumnStats[];
  splitSummary: SplitSummary;
  totalMissingValuesImputed: number;
  numericFeatureCount: number;
  categoricalFeatureCount: number;
  encodedFeatureNames: string[];
  finalFeatureDimension: number;
  scalerType: ScalerType;
  numericImputeStrategy: ImputeNumericStrategy;
  leakageAudit: LeakageAuditItem[];
  previewRows: Record<string, string>[];
}

export interface PreparedSplit {
  X: Float64Array[];
  y: number[]; // integer class index 0..numClasses-1
}

export interface PreprocessedData {
  train: PreparedSplit;
  val: PreparedSplit;
  test: PreparedSplit;
  numFeatures: number;
  numClasses: number;
  classLabels: string[];
  report: PreprocessingReport;
}

export interface ModelHyperparams {
  hiddenLayers: number[];
  activation: ActivationType;
  learningRate: number;
  epochs: number;
  batchSize: number;
  dropoutRate: number;
  l2Lambda: number;
  patience: number;
  minDelta: number;
  seed: number;
}

export interface EpochMetrics {
  epoch: number;
  trainLoss: number;
  valLoss: number;
  trainAccuracy: number;
  valAccuracy: number;
  trainF1: number;
  valF1: number;
  weightL2Norm: number;
  generalizationGapAcc: number;
  generalizationGapLoss: number;
}

export interface SplitEvaluation {
  loss: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1Score: number;
  confusionMatrix: number[][];
}

export type OverfittingSeverity =
  | 'Well-Generalized'
  | 'Mild Overfitting'
  | 'Moderate Overfitting'
  | 'Severe Overfitting'
  | 'Underfitting';

export interface OverfittingAnalysis {
  accuracyGap: number; // trainAcc - valAcc
  lossGap: number; // valLoss - trainLoss
  severity: OverfittingSeverity;
  divergenceEpoch: number | null;
  diagnosis: string;
}

export interface ExperimentModelResult {
  id: RegularizationKind;
  name: string;
  description: string;
  techniqueConfig: {
    dropoutRate: number;
    l2Lambda: number;
    earlyStopping: boolean;
    patience: number;
  };
  history: EpochMetrics[];
  totalEpochsRun: number;
  bestEpoch: number;
  stoppedEarly: boolean;
  stoppedEpoch: number | null;
  trainingTimeMs: number;
  trainMetrics: SplitEvaluation;
  valMetrics: SplitEvaluation;
  testMetrics: SplitEvaluation;
  overfitting: OverfittingAnalysis;
  finalWeightL2Norm: number;
}

export interface ExperimentSuiteRequest {
  datasetId: string;
  csvContent?: string;
  datasetName?: string;
  preprocessing: PreprocessingConfig;
  hyperparams: ModelHyperparams;
  selectedExperiments: RegularizationKind[];
}

export interface BestModelSummary {
  modelId: RegularizationKind;
  modelName: string;
  selectionCriterion: string;
  valLoss: number;
  valAccuracy: number;
  valF1Score: number;
  testAccuracy: number;
  testF1Score: number;
  accuracyGap: number;
  improvementOverBaselineValLoss: number | null;
  improvementOverBaselineTestAcc: number | null;
  rationale: string;
}

export interface ExperimentSuiteResult {
  runId: string;
  timestamp: string;
  datasetId: string;
  datasetName: string;
  preprocessingReport: PreprocessingReport;
  hyperparams: ModelHyperparams;
  models: ExperimentModelResult[];
  bestModel: BestModelSummary;
  markdownReport: string;
}

export interface TrainingProgressEvent {
  type: 'stage' | 'epoch' | 'model_complete' | 'complete' | 'error';
  stage?: string;
  modelId?: RegularizationKind;
  modelName?: string;
  epoch?: number;
  totalEpochs?: number;
  metrics?: EpochMetrics;
  modelResult?: ExperimentModelResult;
  result?: ExperimentSuiteResult;
  error?: string;
}
