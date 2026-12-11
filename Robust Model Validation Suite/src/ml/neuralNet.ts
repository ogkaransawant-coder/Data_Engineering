import { analyzeOverfitting, evaluatePredictions } from './metrics';
import { createSeededRng, gaussianRandom, seededShuffle } from './rng';
import type {
  ActivationType,
  EpochMetrics,
  ExperimentModelResult,
  ModelHyperparams,
  PreprocessedData,
  PreparedSplit,
  RegularizationKind,
} from './types';

interface LayerWeights {
  inDim: number;
  outDim: number;
  W: Float64Array; // [outDim * inDim]
  b: Float64Array; // [outDim]
  mW: Float64Array;
  vW: Float64Array;
  mb: Float64Array;
  vb: Float64Array;
}

interface SnapshotLayer {
  W: Float64Array;
  b: Float64Array;
}

export interface TrainModelOptions {
  id: RegularizationKind;
  name: string;
  description: string;
  hyperparams: ModelHyperparams;
  dropoutRate: number;
  l2Lambda: number;
  earlyStopping: boolean;
  patience: number;
  minDelta: number;
  onEpoch?: (epochMetrics: EpochMetrics, totalEpochs: number) => void;
}

function activate(z: number, fn: ActivationType): number {
  if (fn === 'tanh') return Math.tanh(z);
  if (fn === 'leaky_relu') return z > 0 ? z : 0.01 * z;
  return z > 0 ? z : 0;
}

function activateDerivative(z: number, fn: ActivationType): number {
  if (fn === 'tanh') {
    const t = Math.tanh(z);
    return 1 - t * t;
  }
  if (fn === 'leaky_relu') return z > 0 ? 1 : 0.01;
  return z > 0 ? 1 : 0;
}

function softmax(logits: Float64Array): Float64Array {
  let maxLogit = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > maxLogit) maxLogit = logits[i];
  }
  const exps = new Float64Array(logits.length);
  let sumExp = 0;
  for (let i = 0; i < logits.length; i++) {
    const e = Math.exp(logits[i] - maxLogit);
    exps[i] = e;
    sumExp += e;
  }
  for (let i = 0; i < logits.length; i++) {
    exps[i] /= sumExp || 1;
  }
  return exps;
}

export class RegularizedMLP {
  private layers: LayerWeights[] = [];
  private adamStep = 0;
  private readonly rng: () => number;

  constructor(
    inputDim: number,
    hiddenLayers: number[],
    outputDim: number,
    private readonly activation: ActivationType,
    seed: number
  ) {
    this.rng = createSeededRng(seed);
    const dims = [inputDim, ...hiddenLayers, outputDim];

    for (let l = 0; l < dims.length - 1; l++) {
      const inDim = dims[l];
      const outDim = dims[l + 1];
      const isOutput = l === dims.length - 2;
      const scale =
        !isOutput && (activation === 'relu' || activation === 'leaky_relu')
          ? Math.sqrt(2 / inDim)
          : Math.sqrt(1 / inDim);

      const W = new Float64Array(outDim * inDim);
      for (let i = 0; i < W.length; i++) {
        W[i] = gaussianRandom(this.rng) * scale;
      }

      this.layers.push({
        inDim,
        outDim,
        W,
        b: new Float64Array(outDim),
        mW: new Float64Array(outDim * inDim),
        vW: new Float64Array(outDim * inDim),
        mb: new Float64Array(outDim),
        vb: new Float64Array(outDim),
      });
    }
  }

  public predictProbs(X: Float64Array[]): Float64Array[] {
    return X.map((x) => this.forwardInference(x));
  }

  private forwardInference(x: Float64Array): Float64Array {
    let current = x;
    for (let l = 0; l < this.layers.length; l++) {
      const layer = this.layers[l];
      const isOutput = l === this.layers.length - 1;
      const z = new Float64Array(layer.outDim);
      for (let o = 0; o < layer.outDim; o++) {
        let sum = layer.b[o];
        const rowOffset = o * layer.inDim;
        for (let i = 0; i < layer.inDim; i++) {
          sum += layer.W[rowOffset + i] * current[i];
        }
        z[o] = isOutput ? sum : activate(sum, this.activation);
      }
      current = z;
    }
    return softmax(current);
  }

  public computeWeightL2Norm(): number {
    let sumSq = 0;
    for (const layer of this.layers) {
      for (let i = 0; i < layer.W.length; i++) {
        sumSq += layer.W[i] * layer.W[i];
      }
    }
    return Math.sqrt(sumSq);
  }

  private snapshotWeights(): SnapshotLayer[] {
    return this.layers.map((layer) => ({
      W: new Float64Array(layer.W),
      b: new Float64Array(layer.b),
    }));
  }

  private restoreWeights(snapshot: SnapshotLayer[]): void {
    for (let l = 0; l < this.layers.length; l++) {
      this.layers[l].W.set(snapshot[l].W);
      this.layers[l].b.set(snapshot[l].b);
    }
  }

  private trainBatch(
    batchX: Float64Array[],
    batchY: number[],
    learningRate: number,
    dropoutRate: number,
    l2Lambda: number
  ): void {
    const m = batchX.length;
    if (m === 0) return;

    const numLayers = this.layers.length;
    const gradW = this.layers.map((l) => new Float64Array(l.W.length));
    const gradB = this.layers.map((l) => new Float64Array(l.b.length));
    const keepProb = 1 - dropoutRate;
    const invKeep = dropoutRate > 0 && keepProb > 0 ? 1 / keepProb : 1;

    for (let s = 0; s < m; s++) {
      const activations: Float64Array[] = [batchX[s]];
      const preActivations: Float64Array[] = [];
      const dropoutMasks: (Float64Array | null)[] = [];

      let current = batchX[s];
      for (let l = 0; l < numLayers; l++) {
        const layer = this.layers[l];
        const isOutput = l === numLayers - 1;
        const z = new Float64Array(layer.outDim);
        const a = new Float64Array(layer.outDim);
        let mask: Float64Array | null = null;

        if (!isOutput && dropoutRate > 0) {
          mask = new Float64Array(layer.outDim);
        }

        for (let o = 0; o < layer.outDim; o++) {
          let sum = layer.b[o];
          const rowOffset = o * layer.inDim;
          for (let i = 0; i < layer.inDim; i++) {
            sum += layer.W[rowOffset + i] * current[i];
          }
          z[o] = sum;
          if (isOutput) {
            a[o] = sum;
          } else {
            let act = activate(sum, this.activation);
            if (mask) {
              const keep = this.rng() < keepProb ? invKeep : 0;
              mask[o] = keep;
              act *= keep;
            }
            a[o] = act;
          }
        }

        preActivations.push(z);
        dropoutMasks.push(mask);
        activations.push(a);
        current = a;
      }

      const probs = softmax(current);
      let delta = new Float64Array(probs.length);
      for (let c = 0; c < probs.length; c++) {
        delta[c] = probs[c] - (c === batchY[s] ? 1 : 0);
      }

      for (let l = numLayers - 1; l >= 0; l--) {
        const layer = this.layers[l];
        const prevAct = activations[l];
        const gW = gradW[l];
        const gB = gradB[l];

        for (let o = 0; o < layer.outDim; o++) {
          const d = delta[o];
          gB[o] += d;
          const rowOffset = o * layer.inDim;
          for (let i = 0; i < layer.inDim; i++) {
            gW[rowOffset + i] += d * prevAct[i];
          }
        }

        if (l > 0) {
          const prevZ = preActivations[l - 1];
          const prevMask = dropoutMasks[l - 1];
          const nextDelta = new Float64Array(layer.inDim);
          for (let i = 0; i < layer.inDim; i++) {
            let err = 0;
            for (let o = 0; o < layer.outDim; o++) {
              err += layer.W[o * layer.inDim + i] * delta[o];
            }
            if (prevMask) {
              err *= prevMask[i];
            }
            nextDelta[i] = err * activateDerivative(prevZ[i], this.activation);
          }
          delta = nextDelta;
        }
      }
    }

    // Adam parameter update with L2 weight decay
    this.adamStep += 1;
    const beta1 = 0.9;
    const beta2 = 0.999;
    const eps = 1e-8;
    const beta1Corr = 1 - Math.pow(beta1, this.adamStep);
    const beta2Corr = 1 - Math.pow(beta2, this.adamStep);

    for (let l = 0; l < numLayers; l++) {
      const layer = this.layers[l];
      const gW = gradW[l];
      const gB = gradB[l];

      for (let i = 0; i < layer.W.length; i++) {
        const grad = gW[i] / m + (l2Lambda > 0 ? l2Lambda * layer.W[i] : 0);
        layer.mW[i] = beta1 * layer.mW[i] + (1 - beta1) * grad;
        layer.vW[i] = beta2 * layer.vW[i] + (1 - beta2) * grad * grad;
        const mHat = layer.mW[i] / beta1Corr;
        const vHat = layer.vW[i] / beta2Corr;
        layer.W[i] -= (learningRate * mHat) / (Math.sqrt(vHat) + eps);
      }

      for (let o = 0; o < layer.b.length; o++) {
        const grad = gB[o] / m;
        layer.mb[o] = beta1 * layer.mb[o] + (1 - beta1) * grad;
        layer.vb[o] = beta2 * layer.vb[o] + (1 - beta2) * grad * grad;
        const mHat = layer.mb[o] / beta1Corr;
        const vHat = layer.vb[o] / beta2Corr;
        layer.b[o] -= (learningRate * mHat) / (Math.sqrt(vHat) + eps);
      }
    }
  }

  public fit(
    data: PreprocessedData,
    options: TrainModelOptions
  ): ExperimentModelResult {
    const startTime = Date.now();
    const { epochs, batchSize, learningRate } = options.hyperparams;
    const indices = Array.from({ length: data.train.X.length }, (_, i) => i);

    const history: EpochMetrics[] = [];
    let bestValLoss = Infinity;
    let bestEpoch = 1;
    let bestSnapshot: SnapshotLayer[] = this.snapshotWeights();
    let patienceCounter = 0;
    let stoppedEarly = false;
    let stoppedEpoch: number | null = null;

    for (let epoch = 1; epoch <= epochs; epoch++) {
      const shuffledIdx = seededShuffle(indices, this.rng);

      for (let start = 0; start < shuffledIdx.length; start += batchSize) {
        const end = Math.min(shuffledIdx.length, start + batchSize);
        const batchX: Float64Array[] = [];
        const batchY: number[] = [];
        for (let k = start; k < end; k++) {
          const idx = shuffledIdx[k];
          batchX.push(data.train.X[idx]);
          batchY.push(data.train.y[idx]);
        }
        this.trainBatch(
          batchX,
          batchY,
          learningRate,
          options.dropoutRate,
          options.l2Lambda
        );
      }

      const trainProbs = this.predictProbs(data.train.X);
      const valProbs = this.predictProbs(data.val.X);
      const trainEval = evaluatePredictions(trainProbs, data.train.y, data.numClasses);
      const valEval = evaluatePredictions(valProbs, data.val.y, data.numClasses);

      const epochMetrics: EpochMetrics = {
        epoch,
        trainLoss: trainEval.loss,
        valLoss: valEval.loss,
        trainAccuracy: trainEval.accuracy,
        valAccuracy: valEval.accuracy,
        trainF1: trainEval.f1Score,
        valF1: valEval.f1Score,
        weightL2Norm: this.computeWeightL2Norm(),
        generalizationGapAcc: trainEval.accuracy - valEval.accuracy,
        generalizationGapLoss: valEval.loss - trainEval.loss,
      };
      history.push(epochMetrics);
      options.onEpoch?.(epochMetrics, epochs);

      if (valEval.loss < bestValLoss - options.minDelta) {
        bestValLoss = valEval.loss;
        bestEpoch = epoch;
        bestSnapshot = this.snapshotWeights();
        patienceCounter = 0;
      } else {
        patienceCounter++;
        if (options.earlyStopping && patienceCounter >= options.patience) {
          stoppedEarly = true;
          stoppedEpoch = epoch;
          break;
        }
      }
    }

    // Early stopping restores the best validation checkpoint weights
    if (options.earlyStopping) {
      this.restoreWeights(bestSnapshot);
    }

    const evaluateSplit = (split: PreparedSplit) =>
      evaluatePredictions(this.predictProbs(split.X), split.y, data.numClasses);

    const trainMetrics = evaluateSplit(data.train);
    const valMetrics = evaluateSplit(data.val);
    const testMetrics = evaluateSplit(data.test);
    const overfitting = analyzeOverfitting(history, trainMetrics, valMetrics);

    return {
      id: options.id,
      name: options.name,
      description: options.description,
      techniqueConfig: {
        dropoutRate: options.dropoutRate,
        l2Lambda: options.l2Lambda,
        earlyStopping: options.earlyStopping,
        patience: options.patience,
      },
      history,
      totalEpochsRun: history.length,
      bestEpoch,
      stoppedEarly,
      stoppedEpoch,
      trainingTimeMs: Date.now() - startTime,
      trainMetrics,
      valMetrics,
      testMetrics,
      overfitting,
      finalWeightL2Norm: this.computeWeightL2Norm(),
    };
  }
}
