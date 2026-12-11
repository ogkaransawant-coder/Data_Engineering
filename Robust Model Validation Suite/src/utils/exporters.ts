import type { ExperimentSuiteResult } from '../ml/types';

function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function downloadMarkdownReport(suite: ExperimentSuiteResult): void {
  triggerDownload(
    `valinet-report-${suite.datasetId}-${suite.runId}.md`,
    suite.markdownReport,
    'text/markdown;charset=utf-8'
  );
}

export function downloadJsonResults(suite: ExperimentSuiteResult): void {
  triggerDownload(
    `valinet-results-${suite.datasetId}-${suite.runId}.json`,
    JSON.stringify(suite, null, 2),
    'application/json;charset=utf-8'
  );
}

export function downloadComparisonCsv(suite: ExperimentSuiteResult): void {
  const headers = [
    'model_id',
    'model_name',
    'epochs_run',
    'best_epoch',
    'stopped_early',
    'train_loss',
    'val_loss',
    'test_loss',
    'train_accuracy',
    'val_accuracy',
    'test_accuracy',
    'test_precision',
    'test_recall',
    'test_f1',
    'accuracy_gap',
    'loss_gap',
    'weight_l2_norm',
    'overfitting_severity',
    'training_time_ms',
  ];

  const rows = suite.models.map((m) =>
    [
      m.id,
      `"${m.name}"`,
      m.totalEpochsRun,
      m.bestEpoch,
      m.stoppedEarly,
      m.trainMetrics.loss.toFixed(5),
      m.valMetrics.loss.toFixed(5),
      m.testMetrics.loss.toFixed(5),
      m.trainMetrics.accuracy.toFixed(5),
      m.valMetrics.accuracy.toFixed(5),
      m.testMetrics.accuracy.toFixed(5),
      m.testMetrics.precision.toFixed(5),
      m.testMetrics.recall.toFixed(5),
      m.testMetrics.f1Score.toFixed(5),
      m.overfitting.accuracyGap.toFixed(5),
      m.overfitting.lossGap.toFixed(5),
      m.finalWeightL2Norm.toFixed(5),
      `"${m.overfitting.severity}"`,
      m.trainingTimeMs,
    ].join(',')
  );

  triggerDownload(
    `valinet-comparison-${suite.datasetId}-${suite.runId}.csv`,
    [headers.join(','), ...rows].join('\n') + '\n',
    'text/csv;charset=utf-8'
  );
}
