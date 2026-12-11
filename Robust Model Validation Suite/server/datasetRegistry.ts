import fs from 'node:fs';
import path from 'node:path';
import { parseCsvContent } from '../src/ml/csvParser';
import { inferColumnTypes } from '../src/ml/preprocessor';
import type { ColumnStats } from '../src/ml/types';

export interface DatasetDescriptor {
  id: string;
  name: string;
  description: string;
  filename: string;
  defaultTargetColumn: string;
  headers: string[];
  rowCount: number;
  columnStats: ColumnStats[];
  previewRows: Record<string, string>[];
}

const BUILTIN_CATALOG: Record<
  string,
  { name: string; description: string; defaultTargetColumn: string }
> = {
  clinical_cardio_risk: {
    name: 'Clinical Cardiovascular Risk',
    description:
      '434 patient records (14 duplicates, ~45 missing values) across 11 mixed clinical & lifestyle features predicting high cardiovascular risk.',
    defaultTargetColumn: 'high_risk',
  },
  telecom_customer_churn: {
    name: 'Telecom Customer Churn',
    description:
      '476 subscriber records (16 duplicates, missing charges/usage) with contract & billing categoricals predicting churn.',
    defaultTargetColumn: 'churn',
  },
  credit_default_risk: {
    name: 'Credit Default Risk',
    description:
      '452 loan applicant records (12 duplicates, missing income/DTI) across employment, credit history, and loan purpose features.',
    defaultTargetColumn: 'default_risk',
  },
};

export function getDatasetsDir(): string {
  return path.resolve(process.cwd(), 'datasets');
}

export function loadBuiltinCsv(datasetId: string): { descriptor: DatasetDescriptor; csvContent: string } {
  const filename = `${datasetId}.csv`;
  const filePath = path.join(getDatasetsDir(), filename);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Dataset "${datasetId}" not found.`);
  }
  const csvContent = fs.readFileSync(filePath, 'utf8');
  const parsed = parseCsvContent(csvContent);
  const meta = BUILTIN_CATALOG[datasetId] ?? {
    name: datasetId,
    description: 'Provided CSV dataset',
    defaultTargetColumn: parsed.headers[parsed.headers.length - 1],
  };

  const columnStats = inferColumnTypes(parsed.headers, parsed.rows, meta.defaultTargetColumn);

  return {
    csvContent,
    descriptor: {
      id: datasetId,
      name: meta.name,
      description: meta.description,
      filename,
      defaultTargetColumn: meta.defaultTargetColumn,
      headers: parsed.headers,
      rowCount: parsed.rows.length,
      columnStats,
      previewRows: parsed.rows.slice(0, 8),
    },
  };
}

export function listBuiltinDatasets(): DatasetDescriptor[] {
  const dir = getDatasetsDir();
  if (!fs.existsSync(dir)) return [];

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.csv')).sort();
  return files.map((file) => {
    const id = file.replace(/\.csv$/, '');
    return loadBuiltinCsv(id).descriptor;
  });
}
