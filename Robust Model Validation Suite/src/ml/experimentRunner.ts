import { parseCsvContent } from './csvParser';
import { RegularizedMLP } from './neuralNet';
import { LeakFreePreprocessor } from './preprocessor';
import type {
  BestModelSummary,
  ExperimentModelResult,
  ExperimentSuiteResult,
  ModelHyperparams,
  PreprocessingConfig,
  RegularizationKind,
  TrainingProgressEvent,
} from './types';

export interface RunSuiteParams {
  datasetId: string;
  datasetName: string;
  csvContent: string;
  preprocessing: PreprocessingConfig;
  hyperparams: ModelHyperparams;
  selectedExperiments: RegularizationKind[];
  onProgress?: (event: TrainingProgressEvent) => void;
}

const EXPERIMENT_META: Record<
  RegularizationKind,
  { name: string; description: string }
> = {
  baseline: {
    name: 'Baseline MLP',
    description:
      'Unregularized multi-layer perceptron trained for all epochs without dropout, weight decay, or early stopping.',
  },
  dropout: {
    name: 'Dropout Regularization',
    description:
      'Applies inverted dropout masks across hidden layers during training to break neuron co-adaptation.',
  },
  l2: {
    name: 'L2 Weight Regularization',
    description:
      'Applies L2 weight decay penalty to shrink weight magnitudes and smooth the decision boundary.',
  },
  early_stopping: {
    name: 'Early Stopping',
    description:
      'Monitors validation loss each epoch, halts when progress stalls for patience epochs, and restores best weights.',
  },
  combined: {
    name: 'Combined (Dropout + L2 + Early Stop)',
    description:
      'Combines inverted dropout, L2 weight decay, and validation-monitored early stopping together.',
  },
};

export function selectBestModel(models: ExperimentModelResult[]): BestModelSummary {
  if (models.length === 0) {
    throw new Error('At least one trained model is required to select best model.');
  }

  // Select strictly by validation performance (lowest val loss, then highest val F1)
  const sorted = [...models].sort((a, b) => {
    const lossDiff = a.valMetrics.loss - b.valMetrics.loss;
    if (Math.abs(lossDiff) > 1e-4) return lossDiff;
    return b.valMetrics.f1Score - a.valMetrics.f1Score;
  });

  const winner = sorted[0];
  const baseline = models.find((m) => m.id === 'baseline');

  const improvementOverBaselineValLoss =
    baseline && baseline.id !== winner.id
      ? baseline.valMetrics.loss - winner.valMetrics.loss
      : null;

  const improvementOverBaselineTestAcc =
    baseline && baseline.id !== winner.id
      ? winner.testMetrics.accuracy - baseline.testMetrics.accuracy
      : null;

  const rationaleParts = [
    `${winner.name} achieved the lowest validation loss (${winner.valMetrics.loss.toFixed(4)}) with ${(winner.valMetrics.accuracy * 100).toFixed(1)}% validation accuracy and ${(winner.valMetrics.f1Score * 100).toFixed(1)}% validation F1.`,
  ];

  if (improvementOverBaselineValLoss !== null) {
    rationaleParts.push(
      `Compared to the unregularized Baseline, validation loss improved by ${improvementOverBaselineValLoss >= 0 ? '-' : '+'}${Math.abs(improvementOverBaselineValLoss).toFixed(4)} and generalization gap shifted to ${(winner.overfitting.accuracyGap * 100).toFixed(1)}%.`
    );
  }
  rationaleParts.push(
    `Held-out test evaluation confirms ${(winner.testMetrics.accuracy * 100).toFixed(1)}% accuracy (${(winner.testMetrics.f1Score * 100).toFixed(1)}% F1).`
  );

  return {
    modelId: winner.id,
    modelName: winner.name,
    selectionCriterion: 'Lowest Validation Loss (tie-breaker: Validation F1-Score)',
    valLoss: winner.valMetrics.loss,
    valAccuracy: winner.valMetrics.accuracy,
    valF1Score: winner.valMetrics.f1Score,
    testAccuracy: winner.testMetrics.accuracy,
    testF1Score: winner.testMetrics.f1Score,
    accuracyGap: winner.overfitting.accuracyGap,
    improvementOverBaselineValLoss,
    improvementOverBaselineTestAcc,
    rationale: rationaleParts.join(' '),
  };
}

export function generateMarkdownReport(
  result: Omit<ExperimentSuiteResult, 'markdownReport'>
): string {
  const { preprocessingReport: prep, models, bestModel, hyperparams } = result;
  const lines: string[] = [];

  lines.push(`# Model Validation & Regularization Experiment Report`);
  lines.push(`- **Run ID:** \`${result.runId}\``);
  lines.push(`- **Timestamp:** ${result.timestamp}`);
  lines.push(`- **Dataset:** ${result.datasetName} (\`${result.datasetId}\`)`);
  lines.push(`- **Target Column:** \`${prep.targetColumn}\` (${prep.classLabels.join(', ')})`);
  lines.push('');

  lines.push(`## 1. Dataset & Leakage-Free Preprocessing Summary`);
  lines.push(`- **Raw Rows:** ${prep.splitSummary.totalRawRows}`);
  lines.push(`- **Exact Duplicates Removed:** ${prep.splitSummary.duplicatesRemoved}`);
  lines.push(`- **Clean Rows:** ${prep.splitSummary.cleanRows}`);
  lines.push(`- **Missing Values Imputed:** ${prep.totalMissingValuesImputed} (${prep.numericImputeStrategy} for numeric, mode for categorical, fitted on train split only)`);
  lines.push(`- **Final Encoded Feature Dimension:** ${prep.finalFeatureDimension} (${prep.numericFeatureCount} numeric + ${prep.finalFeatureDimension - prep.numericFeatureCount} one-hot indicators)`);
  lines.push(`- **Stratified Split:** Train ${prep.splitSummary.trainCount} / Validation ${prep.splitSummary.valCount} / Test ${prep.splitSummary.testCount}`);
  lines.push(`- **Scaler:** ${prep.scalerType === 'standard' ? 'StandardScaler (z-score)' : 'MinMaxScaler ([0, 1])'} — fitted strictly on training split`);
  lines.push('');

  lines.push(`## 2. Shared Network & Regularization Hyperparameters`);
  lines.push(`- **Hidden Architecture:** \`[${hyperparams.hiddenLayers.join(', ')}]\` (${hyperparams.activation})`);
  lines.push(`- **Learning Rate:** ${hyperparams.learningRate} | **Batch Size:** ${hyperparams.batchSize} | **Max Epochs:** ${hyperparams.epochs}`);
  lines.push(`- **Dropout Rate:** ${hyperparams.dropoutRate} | **L2 Coefficient:** ${hyperparams.l2Lambda} | **Early Stopping Patience:** ${hyperparams.patience} (minDelta: ${hyperparams.minDelta})`);
  lines.push('');

  lines.push(`## 3. Model Performance Comparison`);
  lines.push(`| Model | Train Acc | Val Acc | Test Acc | Test Prec | Test Recall | Test F1 | Val Loss | Test Loss | Acc Gap | Status |`);
  lines.push(`|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|`);
  for (const m of models) {
    lines.push(
      `| ${m.name} | ${(m.trainMetrics.accuracy * 100).toFixed(1)}% | ${(m.valMetrics.accuracy * 100).toFixed(1)}% | ${(m.testMetrics.accuracy * 100).toFixed(1)}% | ${(m.testMetrics.precision * 100).toFixed(1)}% | ${(m.testMetrics.recall * 100).toFixed(1)}% | ${(m.testMetrics.f1Score * 100).toFixed(1)}% | ${m.valMetrics.loss.toFixed(4)} | ${m.testMetrics.loss.toFixed(4)} | ${(m.overfitting.accuracyGap * 100).toFixed(1)}% | ${m.overfitting.severity} |`
    );
  }
  lines.push('');

  lines.push(`## 4. Best Model Identification`);
  lines.push(`- **Winner:** **${bestModel.modelName}**`);
  lines.push(`- **Selection Criterion:** ${bestModel.selectionCriterion}`);
  lines.push(`- **Rationale:** ${bestModel.rationale}`);
  lines.push('');

  lines.push(`## 5. Overfitting Diagnostics`);
  for (const m of models) {
    lines.push(`- **${m.name}** (${m.overfitting.severity}): ${m.overfitting.diagnosis}`);
  }

  return lines.join('\n');
}

export async function runExperimentSuite(
  params: RunSuiteParams
): Promise<ExperimentSuiteResult> {
  const { datasetId, datasetName, csvContent, preprocessing, hyperparams, selectedExperiments, onProgress } = params;

  onProgress?.({ type: 'stage', stage: 'Parsing dataset & running leakage-free preprocessing...' });
  const parsed = parseCsvContent(csvContent);
  const preprocessor = new LeakFreePreprocessor(preprocessing);
  const preparedData = preprocessor.fitTransform(parsed.headers, parsed.rows);

  const models: ExperimentModelResult[] = [];
  const experimentsToRun: RegularizationKind[] =
    selectedExperiments.length > 0
      ? selectedExperiments
      : ['baseline', 'dropout', 'l2', 'early_stopping'];

  for (const kind of experimentsToRun) {
    const meta = EXPERIMENT_META[kind];
    const dropoutRate = kind === 'dropout' || kind === 'combined' ? hyperparams.dropoutRate : 0;
    const l2Lambda = kind === 'l2' || kind === 'combined' ? hyperparams.l2Lambda : 0;
    const earlyStopping = kind === 'early_stopping' || kind === 'combined';

    onProgress?.({
      type: 'stage',
      stage: `Training ${meta.name}...`,
      modelId: kind,
      modelName: meta.name,
    });

    const net = new RegularizedMLP(
      preparedData.numFeatures,
      hyperparams.hiddenLayers,
      preparedData.numClasses,
      hyperparams.activation,
      hyperparams.seed
    );

    const result = net.fit(preparedData, {
      id: kind,
      name: meta.name,
      description: meta.description,
      hyperparams,
      dropoutRate,
      l2Lambda,
      earlyStopping,
      patience: hyperparams.patience,
      minDelta: hyperparams.minDelta,
      onEpoch: (epochMetrics, totalEpochs) => {
        onProgress?.({
          type: 'epoch',
          modelId: kind,
          modelName: meta.name,
          epoch: epochMetrics.epoch,
          totalEpochs,
          metrics: epochMetrics,
        });
      },
    });

    models.push(result);
    onProgress?.({
      type: 'model_complete',
      modelId: kind,
      modelName: meta.name,
      modelResult: result,
    });
  }

  const bestModel = selectBestModel(models);
  const runId = `run_${Date.now().toString(36)}`;
  const timestamp = new Date().toISOString();

  const partialResult: Omit<ExperimentSuiteResult, 'markdownReport'> = {
    runId,
    timestamp,
    datasetId,
    datasetName,
    preprocessingReport: preparedData.report,
    hyperparams,
    models,
    bestModel,
  };

  const fullResult: ExperimentSuiteResult = {
    ...partialResult,
    markdownReport: generateMarkdownReport(partialResult),
  };

  onProgress?.({ type: 'complete', result: fullResult });
  return fullResult;
}
