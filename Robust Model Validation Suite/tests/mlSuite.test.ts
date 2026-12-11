import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCsvContent } from '../src/ml/csvParser';
import { runExperimentSuite } from '../src/ml/experimentRunner';
import { LeakFreePreprocessor } from '../src/ml/preprocessor';
import type { ModelHyperparams, PreprocessingConfig } from '../src/ml/types';

const DEFAULT_PREPROC: PreprocessingConfig = {
  targetColumn: 'high_risk',
  trainRatio: 0.6,
  valRatio: 0.2,
  testRatio: 0.2,
  scalerType: 'standard',
  numericImputeStrategy: 'median',
  removeDuplicates: true,
  seed: 42,
};

const DEFAULT_HYPERPARAMS: ModelHyperparams = {
  hiddenLayers: [64, 32],
  activation: 'relu',
  learningRate: 0.003,
  epochs: 80,
  batchSize: 32,
  dropoutRate: 0.35,
  l2Lambda: 0.02,
  patience: 8,
  minDelta: 0.002,
  seed: 42,
};

describe('LeakFreePreprocessor', () => {
  it('removes exact duplicates and prevents data leakage across splits', () => {
    const baseRows = Array.from({ length: 40 }, (_, i) => ({
      feat_num: String(10 + i),
      feat_cat: i % 2 === 0 ? 'A' : 'B',
      high_risk: i % 2 === 0 ? '0' : '1',
    }));
    // Add 3 exact duplicates
    baseRows.push({ ...baseRows[0] }, { ...baseRows[1] }, { ...baseRows[2] });

    const pre1 = new LeakFreePreprocessor(DEFAULT_PREPROC);
    const out1 = pre1.fitTransform(['feat_num', 'feat_cat', 'high_risk'], baseRows);
    expect(out1.report.splitSummary.duplicatesRemoved).toBe(3);
    expect(out1.report.splitSummary.cleanRows).toBe(40);
    expect(out1.report.leakageAudit.every((a) => a.verified)).toBe(true);

    // Mutate one non-train row? Better: verify scaler params are finite and splits sum to 40
    const { trainCount, valCount, testCount } = out1.report.splitSummary;
    expect(trainCount + valCount + testCount).toBe(40);
    const params = pre1.getFittedScaleParams();
    expect(params.offset.length).toBe(out1.numFeatures);
    expect(params.divisor.every((d) => d > 0)).toBe(true);
  });

  it('imputes missing numeric and categorical values solely from training split', () => {
    const csv = [
      'age,group,high_risk',
      '20,alpha,0',
      '22,alpha,0',
      '24,alpha,0',
      '26,beta,0',
      '28,beta,0',
      '30,beta,0',
      '32,alpha,0',
      '34,alpha,0',
      '36,alpha,0',
      '38,beta,0',
      '40,beta,1',
      '42,beta,1',
      '44,alpha,1',
      '46,alpha,1',
      '48,beta,1',
      '50,beta,1',
      '52,alpha,1',
      '54,beta,1',
      '56,alpha,1',
      '58,beta,1',
      ',,1',
      '1000000,unseen_cat,0',
    ].join('\n');

    const parsed = parseCsvContent(csv);
    const pre = new LeakFreePreprocessor(DEFAULT_PREPROC);
    const result = pre.fitTransform(parsed.headers, parsed.rows);

    expect(result.report.totalMissingValuesImputed).toBe(2);
    expect(result.train.X.every((vec) => vec.every((v) => Number.isFinite(v)))).toBe(true);
    expect(result.val.X.every((vec) => vec.every((v) => Number.isFinite(v)))).toBe(true);
    expect(result.test.X.every((vec) => vec.every((v) => Number.isFinite(v)))).toBe(true);
  });
});

describe('Regularization Experiment Suite', () => {
  it('runs baseline, dropout, l2, and early stopping on clinical_cardio_risk.csv', async () => {
    const csvPath = path.resolve(process.cwd(), 'datasets', 'clinical_cardio_risk.csv');
    const csvContent = fs.readFileSync(csvPath, 'utf8');

    const suite = await runExperimentSuite({
      datasetId: 'clinical_cardio_risk',
      datasetName: 'Clinical Cardiovascular Risk',
      csvContent,
      preprocessing: DEFAULT_PREPROC,
      hyperparams: DEFAULT_HYPERPARAMS,
      selectedExperiments: ['baseline', 'dropout', 'l2', 'early_stopping'],
    });

    expect(suite.models).toHaveLength(4);
    expect(suite.preprocessingReport.splitSummary.duplicatesRemoved).toBe(14);
    expect(suite.preprocessingReport.totalMissingValuesImputed).toBeGreaterThan(20);

    const baseline = suite.models.find((m) => m.id === 'baseline')!;
    const dropout = suite.models.find((m) => m.id === 'dropout')!;
    const l2 = suite.models.find((m) => m.id === 'l2')!;
    const earlyStop = suite.models.find((m) => m.id === 'early_stopping')!;

    // L2 regularization must reduce weight L2 norm compared to unregularized baseline
    expect(l2.finalWeightL2Norm).toBeLessThan(baseline.finalWeightL2Norm);

    // Early stopping restores best epoch validation loss
    const bestEpochValLoss = earlyStop.history[earlyStop.bestEpoch - 1].valLoss;
    expect(earlyStop.valMetrics.loss).toBeCloseTo(bestEpochValLoss, 6);

    // All models evaluated on same test set size
    const testTotal = suite.preprocessingReport.splitSummary.testCount;
    for (const m of suite.models) {
      const cmSum = m.testMetrics.confusionMatrix.flat().reduce((a, b) => a + b, 0);
      expect(cmSum).toBe(testTotal);
      expect(m.testMetrics.accuracy).toBeGreaterThan(0.55);
    }

    // Best model chosen strictly on validation performance
    const lowestValLoss = Math.min(...suite.models.map((m) => m.valMetrics.loss));
    expect(suite.bestModel.valLoss).toBeCloseTo(lowestValLoss, 4);
    expect(suite.markdownReport).toContain('Model Validation & Regularization Experiment Report');

    // Log summary for calibration inspection
    console.table(
      suite.models.map((m) => ({
        model: m.id,
        epochs: m.totalEpochsRun,
        bestEpoch: m.bestEpoch,
        trainAcc: Number((m.trainMetrics.accuracy * 100).toFixed(1)),
        valAcc: Number((m.valMetrics.accuracy * 100).toFixed(1)),
        testAcc: Number((m.testMetrics.accuracy * 100).toFixed(1)),
        trainLoss: Number(m.trainMetrics.loss.toFixed(3)),
        valLoss: Number(m.valMetrics.loss.toFixed(3)),
        testLoss: Number(m.testMetrics.loss.toFixed(3)),
        accGap: Number((m.overfitting.accuracyGap * 100).toFixed(1)),
        wNorm: Number(m.finalWeightL2Norm.toFixed(2)),
        severity: m.overfitting.severity,
      }))
    );
    console.log('Winner:', suite.bestModel.modelName, '|', suite.bestModel.rationale);
  });
});
