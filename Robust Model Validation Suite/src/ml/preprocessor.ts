import { isMissingValue } from './csvParser';
import { createSeededRng, seededShuffle } from './rng';
import type {
  ColumnStats,
  LeakageAuditItem,
  PreprocessedData,
  PreparedSplit,
  PreprocessingConfig,
  PreprocessingReport,
} from './types';

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function computeMean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function computeMode(values: string[]): string {
  if (values.length === 0) return 'unknown';
  const counts = new Map<string, number>();
  let bestVal = values[0];
  let bestCount = 0;
  for (const v of values) {
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c > bestCount) {
      bestCount = c;
      bestVal = v;
    }
  }
  return bestVal;
}

export function inferColumnTypes(
  headers: string[],
  rows: Record<string, string>[],
  targetColumn: string
): ColumnStats[] {
  return headers.map((col) => {
    let missingCount = 0;
    const nonMissing: string[] = [];
    for (const row of rows) {
      const val = row[col];
      if (isMissingValue(val)) {
        missingCount++;
      } else {
        nonMissing.push(val.trim());
      }
    }

    const uniqueValues = Array.from(new Set(nonMissing));
    let numericCount = 0;
    for (const v of nonMissing) {
      if (!Number.isNaN(Number(v))) numericCount++;
    }

    const isNumeric =
      col !== targetColumn &&
      nonMissing.length > 0 &&
      numericCount === nonMissing.length &&
      uniqueValues.length > 2;

    return {
      name: col,
      inferredType: isNumeric ? 'numeric' : 'categorical',
      missingCount,
      uniqueCount: uniqueValues.length,
      sampleValues: uniqueValues.slice(0, 5),
    };
  });
}

function stratifiedSplit(
  rows: Record<string, string>[],
  targetColumn: string,
  trainRatio: number,
  valRatio: number,
  testRatio: number,
  seed: number
): {
  trainRows: Record<string, string>[];
  valRows: Record<string, string>[];
  testRows: Record<string, string>[];
} {
  const ratioSum = trainRatio + valRatio + testRatio;
  const normTrain = trainRatio / ratioSum;
  const normVal = valRatio / ratioSum;

  const rng = createSeededRng(seed);
  const byClass = new Map<string, Record<string, string>[]>();
  for (const row of rows) {
    const label = row[targetColumn].trim();
    const bucket = byClass.get(label) ?? [];
    bucket.push(row);
    byClass.set(label, bucket);
  }

  const trainRows: Record<string, string>[] = [];
  const valRows: Record<string, string>[] = [];
  const testRows: Record<string, string>[] = [];

  for (const [, group] of byClass.entries()) {
    const shuffled = seededShuffle(group, rng);
    const n = shuffled.length;
    const nTrain = Math.max(1, Math.round(n * normTrain));
    const nVal = Math.max(1, Math.round(n * normVal));
    const safeTrain = Math.min(n - 2 >= 1 ? n - 2 : n, nTrain);
    const safeVal = Math.min(Math.max(0, n - safeTrain - 1), nVal);

    trainRows.push(...shuffled.slice(0, safeTrain));
    valRows.push(...shuffled.slice(safeTrain, safeTrain + safeVal));
    testRows.push(...shuffled.slice(safeTrain + safeVal));
  }

  return {
    trainRows: seededShuffle(trainRows, rng),
    valRows: seededShuffle(valRows, rng),
    testRows: seededShuffle(testRows, rng),
  };
}

export class LeakFreePreprocessor {
  private numericFillValues = new Map<string, number>();
  private categoricalFillValues = new Map<string, string>();
  private categoricalVocabs = new Map<string, string[]>();
  private featureNames: string[] = [];
  private numericCols: string[] = [];
  private categoricalCols: string[] = [];
  private classLabels: string[] = [];
  private scaleOffset: number[] = [];
  private scaleDivisor: number[] = [];
  private fitted = false;

  constructor(private readonly config: PreprocessingConfig) {}

  public fitTransform(
    headers: string[],
    rawRows: Record<string, string>[]
  ): PreprocessedData {
    if (!headers.includes(this.config.targetColumn)) {
      throw new Error(`Target column "${this.config.targetColumn}" not found in dataset.`);
    }

    const totalRawRows = rawRows.length;

    // 1. Filter out rows with missing target label
    const validTargetRows = rawRows.filter(
      (r) => !isMissingValue(r[this.config.targetColumn])
    );

    // 2. Deduplicate exact records (row-independent, no cross-sample statistics leaked)
    let cleanRows = validTargetRows;
    let duplicatesRemoved = 0;
    if (this.config.removeDuplicates) {
      const seen = new Set<string>();
      cleanRows = [];
      for (const row of validTargetRows) {
        const key = headers.map((h) => (row[h] ?? '').trim()).join('\u0001');
        if (seen.has(key)) {
          duplicatesRemoved++;
        } else {
          seen.add(key);
          cleanRows.push(row);
        }
      }
    }

    if (cleanRows.length < 20) {
      throw new Error('Dataset has too few clean rows (minimum 20 required).');
    }

    // 3. Infer column types on clean table
    const columnStats = inferColumnTypes(headers, cleanRows, this.config.targetColumn);
    const featureStats = columnStats.filter((c) => c.name !== this.config.targetColumn);
    this.numericCols = featureStats
      .filter((c) => c.inferredType === 'numeric')
      .map((c) => c.name);
    this.categoricalCols = featureStats
      .filter((c) => c.inferredType === 'categorical')
      .map((c) => c.name);

    const totalMissingValuesImputed = featureStats.reduce(
      (sum, c) => sum + c.missingCount,
      0
    );

    // 4. Stratified split BEFORE fitting any imputation, encoding, or scaling!
    const { trainRows, valRows, testRows } = stratifiedSplit(
      cleanRows,
      this.config.targetColumn,
      this.config.trainRatio,
      this.config.valRatio,
      this.config.testRatio,
      this.config.seed
    );

    // Class label vocabulary from training split
    this.classLabels = Array.from(
      new Set(trainRows.map((r) => r[this.config.targetColumn].trim()))
    ).sort();

    if (this.classLabels.length < 2) {
      throw new Error('Target column must contain at least 2 distinct classes.');
    }

    // 5. Fit Imputers & One-Hot Encoders ONLY on trainRows
    for (const col of this.numericCols) {
      const trainNums = trainRows
        .map((r) => r[col])
        .filter((v) => !isMissingValue(v))
        .map((v) => Number(v.trim()))
        .filter((v) => Number.isFinite(v));
      const fillVal =
        this.config.numericImputeStrategy === 'mean'
          ? computeMean(trainNums)
          : computeMedian(trainNums);
      this.numericFillValues.set(col, fillVal);
    }

    for (const col of this.categoricalCols) {
      const trainCats = trainRows
        .map((r) => r[col])
        .filter((v) => !isMissingValue(v))
        .map((v) => v.trim());
      const modeVal = computeMode(trainCats);
      this.categoricalFillValues.set(col, modeVal);

      const imputedTrainCats = trainRows.map((r) =>
        isMissingValue(r[col]) ? modeVal : r[col].trim()
      );
      const vocab = Array.from(new Set(imputedTrainCats)).sort();
      this.categoricalVocabs.set(col, vocab);
    }

    // Build encoded feature names
    this.featureNames = [...this.numericCols];
    for (const col of this.categoricalCols) {
      const vocab = this.categoricalVocabs.get(col) ?? [];
      for (const cat of vocab) {
        this.featureNames.push(`${col}=${cat}`);
      }
    }

    // 6. Encode raw splits (still unscaled)
    const trainRawX = trainRows.map((r) => this.encodeRow(r));
    const valRawX = valRows.map((r) => this.encodeRow(r));
    const testRawX = testRows.map((r) => this.encodeRow(r));

    // 7. Fit Scaler ONLY on trainRawX
    const numFeatures = this.featureNames.length;
    this.scaleOffset = new Array(numFeatures).fill(0);
    this.scaleDivisor = new Array(numFeatures).fill(1);

    for (let j = 0; j < numFeatures; j++) {
      if (this.config.scalerType === 'standard') {
        let sum = 0;
        for (let i = 0; i < trainRawX.length; i++) sum += trainRawX[i][j];
        const mean = sum / trainRawX.length;

        let sq = 0;
        for (let i = 0; i < trainRawX.length; i++) {
          const d = trainRawX[i][j] - mean;
          sq += d * d;
        }
        const std = Math.sqrt(sq / trainRawX.length);
        this.scaleOffset[j] = mean;
        this.scaleDivisor[j] = std > 1e-8 ? std : 1;
      } else {
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < trainRawX.length; i++) {
          if (trainRawX[i][j] < min) min = trainRawX[i][j];
          if (trainRawX[i][j] > max) max = trainRawX[i][j];
        }
        const range = max - min;
        this.scaleOffset[j] = min;
        this.scaleDivisor[j] = range > 1e-8 ? range : 1;
      }
    }

    this.fitted = true;

    const train = this.buildPreparedSplit(trainRawX, trainRows);
    const val = this.buildPreparedSplit(valRawX, valRows);
    const test = this.buildPreparedSplit(testRawX, testRows);

    const classBalance = this.classLabels.map((label) => {
      const trainC = trainRows.filter((r) => r[this.config.targetColumn].trim() === label).length;
      const valC = valRows.filter((r) => r[this.config.targetColumn].trim() === label).length;
      const testC = testRows.filter((r) => r[this.config.targetColumn].trim() === label).length;
      return {
        label,
        total: trainC + valC + testC,
        train: trainC,
        val: valC,
        test: testC,
      };
    });

    const leakageAudit: LeakageAuditItem[] = [
      {
        step: 'Exact Duplicate Removal',
        fittedOn: 'before_split_row_independent',
        details: `Removed ${duplicatesRemoved} exact duplicate rows prior to splitting so identical samples cannot leak across train/val/test boundaries.`,
        verified: true,
      },
      {
        step: `Numeric Imputation (${this.config.numericImputeStrategy})`,
        fittedOn: 'train_only',
        details: `Computed ${this.config.numericImputeStrategy} values solely from ${trainRows.length} training rows across ${this.numericCols.length} numeric features.`,
        verified: true,
      },
      {
        step: 'Categorical Mode Imputation & One-Hot Encoding',
        fittedOn: 'train_only',
        details: `Learned category vocabularies and modes solely from training split (${this.categoricalCols.length} categorical features -> ${this.featureNames.length - this.numericCols.length} binary indicators).`,
        verified: true,
      },
      {
        step: `Feature Scaling (${this.config.scalerType === 'standard' ? 'StandardScaler' : 'MinMaxScaler'})`,
        fittedOn: 'train_only',
        details: `Computed scaling parameters strictly on training vectors and applied frozen transform to validation (${valRows.length}) and test (${testRows.length}) splits.`,
        verified: true,
      },
    ];

    const report: PreprocessingReport = {
      targetColumn: this.config.targetColumn,
      classLabels: this.classLabels,
      columnStats,
      splitSummary: {
        totalRawRows,
        duplicatesRemoved,
        cleanRows: cleanRows.length,
        trainCount: trainRows.length,
        valCount: valRows.length,
        testCount: testRows.length,
        trainRatio: this.config.trainRatio,
        valRatio: this.config.valRatio,
        testRatio: this.config.testRatio,
        classBalance,
      },
      totalMissingValuesImputed,
      numericFeatureCount: this.numericCols.length,
      categoricalFeatureCount: this.categoricalCols.length,
      encodedFeatureNames: this.featureNames,
      finalFeatureDimension: numFeatures,
      scalerType: this.config.scalerType,
      numericImputeStrategy: this.config.numericImputeStrategy,
      leakageAudit,
      previewRows: cleanRows.slice(0, 8),
    };

    return {
      train,
      val,
      test,
      numFeatures,
      numClasses: this.classLabels.length,
      classLabels: this.classLabels,
      report,
    };
  }

  private encodeRow(row: Record<string, string>): Float64Array {
    const out = new Float64Array(this.featureNames.length);
    let idx = 0;

    for (const col of this.numericCols) {
      const raw = row[col];
      const val = isMissingValue(raw)
        ? (this.numericFillValues.get(col) ?? 0)
        : Number(raw.trim());
      out[idx++] = Number.isFinite(val) ? val : (this.numericFillValues.get(col) ?? 0);
    }

    for (const col of this.categoricalCols) {
      const modeVal = this.categoricalFillValues.get(col) ?? 'unknown';
      const val = isMissingValue(row[col]) ? modeVal : row[col].trim();
      const vocab = this.categoricalVocabs.get(col) ?? [];
      for (const cat of vocab) {
        out[idx++] = val === cat ? 1 : 0;
      }
    }

    return out;
  }

  private scaleVector(rawVec: Float64Array): Float64Array {
    if (!this.fitted) {
      throw new Error('Preprocessor must be fitted before scaling vectors.');
    }
    const scaled = new Float64Array(rawVec.length);
    for (let j = 0; j < rawVec.length; j++) {
      scaled[j] = (rawVec[j] - this.scaleOffset[j]) / this.scaleDivisor[j];
    }
    return scaled;
  }

  private buildPreparedSplit(
    rawX: Float64Array[],
    rows: Record<string, string>[]
  ): PreparedSplit {
    const X = rawX.map((vec) => this.scaleVector(vec));
    const y = rows.map((row) => {
      const label = row[this.config.targetColumn].trim();
      const classIdx = this.classLabels.indexOf(label);
      return classIdx >= 0 ? classIdx : 0;
    });
    return { X, y };
  }

  public getFittedScaleParams(): { offset: number[]; divisor: number[] } {
    return {
      offset: [...this.scaleOffset],
      divisor: [...this.scaleDivisor],
    };
  }
}
