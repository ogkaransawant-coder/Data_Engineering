import type { EpochMetrics, OverfittingAnalysis, OverfittingSeverity, SplitEvaluation } from './types';

export function evaluatePredictions(
  probs: Float64Array[],
  targets: number[],
  numClasses: number
): SplitEvaluation {
  const n = targets.length;
  if (n === 0) {
    return {
      loss: 0,
      accuracy: 0,
      precision: 0,
      recall: 0,
      f1Score: 0,
      confusionMatrix: Array.from({ length: numClasses }, () => new Array(numClasses).fill(0)),
    };
  }

  const cm: number[][] = Array.from({ length: numClasses }, () =>
    new Array(numClasses).fill(0)
  );
  let totalLoss = 0;
  let correct = 0;

  for (let i = 0; i < n; i++) {
    const p = probs[i];
    const actual = targets[i];
    const probActual = Math.max(1e-12, Math.min(1 - 1e-12, p[actual] ?? 1e-12));
    totalLoss += -Math.log(probActual);

    let pred = 0;
    let maxP = p[0] ?? -1;
    for (let c = 1; c < numClasses; c++) {
      if (p[c] > maxP) {
        maxP = p[c];
        pred = c;
      }
    }
    if (pred === actual) correct++;
    cm[actual][pred]++;
  }

  const computeClassMetrics = (cls: number) => {
    const tp = cm[cls][cls];
    let fp = 0;
    let fn = 0;
    for (let r = 0; r < numClasses; r++) {
      if (r !== cls) fp += cm[r][cls];
    }
    for (let c = 0; c < numClasses; c++) {
      if (c !== cls) fn += cm[cls][c];
    }
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return { precision, recall, f1 };
  };

  let precision = 0;
  let recall = 0;
  let f1Score = 0;

  if (numClasses === 2) {
    const pos = computeClassMetrics(1);
    precision = pos.precision;
    recall = pos.recall;
    f1Score = pos.f1;
  } else {
    for (let c = 0; c < numClasses; c++) {
      const m = computeClassMetrics(c);
      precision += m.precision;
      recall += m.recall;
      f1Score += m.f1;
    }
    precision /= numClasses;
    recall /= numClasses;
    f1Score /= numClasses;
  }

  return {
    loss: totalLoss / n,
    accuracy: correct / n,
    precision,
    recall,
    f1Score,
    confusionMatrix: cm,
  };
}

export function analyzeOverfitting(
  history: EpochMetrics[],
  trainMetrics: SplitEvaluation,
  valMetrics: SplitEvaluation
): OverfittingAnalysis {
  const accuracyGap = trainMetrics.accuracy - valMetrics.accuracy;
  const lossGap = valMetrics.loss - trainMetrics.loss;

  let minValLoss = Infinity;
  let divergenceEpoch: number | null = null;

  for (const pt of history) {
    if (pt.valLoss < minValLoss) {
      minValLoss = pt.valLoss;
    } else if (
      pt.epoch >= 5 &&
      divergenceEpoch === null &&
      pt.valLoss - minValLoss > 0.03 &&
      pt.trainLoss < minValLoss
    ) {
      divergenceEpoch = pt.epoch;
    }
  }

  let severity: OverfittingSeverity;
  let diagnosis: string;

  if (trainMetrics.accuracy < 0.65 && valMetrics.accuracy < 0.65) {
    severity = 'Underfitting';
    diagnosis = `Both training (${(trainMetrics.accuracy * 100).toFixed(1)}%) and validation (${(valMetrics.accuracy * 100).toFixed(1)}%) accuracy are low, indicating insufficient capacity or overly strong regularization.`;
  } else if (accuracyGap >= 0.11 || lossGap >= 0.25) {
    severity = 'Severe Overfitting';
    diagnosis = `Large generalization gap (${(accuracyGap * 100).toFixed(1)}% accuracy drop, +${lossGap.toFixed(3)} validation loss excess). Model memorized training noise${divergenceEpoch ? ` starting around epoch ${divergenceEpoch}` : ''}.`;
  } else if (accuracyGap >= 0.055 || lossGap >= 0.12) {
    severity = 'Moderate Overfitting';
    diagnosis = `Noticeable divergence between training and validation (${(accuracyGap * 100).toFixed(1)}% acc gap, +${lossGap.toFixed(3)} loss gap). Stronger regularization or early stopping recommended.`;
  } else if (accuracyGap >= 0.025 || lossGap >= 0.05) {
    severity = 'Mild Overfitting';
    diagnosis = `Slight generalization gap (${(accuracyGap * 100).toFixed(1)}% acc gap, +${lossGap.toFixed(3)} loss gap). Regularization keeps validation behavior largely stable.`;
  } else {
    severity = 'Well-Generalized';
    diagnosis = `Training and validation performance remain tightly aligned (${(accuracyGap * 100).toFixed(1)}% acc gap, ${lossGap >= 0 ? '+' : ''}${lossGap.toFixed(3)} loss gap), showing strong generalization.`;
  }

  return {
    accuracyGap,
    lossGap,
    severity,
    divergenceEpoch,
    diagnosis,
  };
}
