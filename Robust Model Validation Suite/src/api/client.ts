import type {
  ColumnStats,
  ExperimentSuiteRequest,
  ExperimentSuiteResult,
  PreprocessingConfig,
  PreprocessingReport,
  TrainingProgressEvent,
} from '../ml/types';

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

export async function fetchDatasets(): Promise<DatasetDescriptor[]> {
  const res = await fetch('/api/datasets');
  if (!res.ok) throw new Error('Failed to load datasets.');
  const data = (await res.json()) as { datasets: DatasetDescriptor[] };
  return data.datasets;
}

export async function inspectUploadedCsv(
  csvContent: string,
  name: string,
  targetColumn?: string
): Promise<DatasetDescriptor> {
  const res = await fetch('/api/datasets/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ csvContent, name, targetColumn }),
  });
  const data = (await res.json()) as { descriptor?: DatasetDescriptor; error?: string };
  if (!res.ok || !data.descriptor) {
    throw new Error(data.error || 'Failed to inspect CSV file.');
  }
  return data.descriptor;
}

export async function runPreprocessingPreview(
  datasetId: string,
  preprocessing: PreprocessingConfig,
  csvContent?: string
): Promise<PreprocessingReport> {
  const res = await fetch('/api/preprocess', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ datasetId, csvContent, preprocessing }),
  });
  const data = (await res.json()) as { report?: PreprocessingReport; error?: string };
  if (!res.ok || !data.report) {
    throw new Error(data.error || 'Failed to preprocess dataset.');
  }
  return data.report;
}

export async function streamExperiments(
  payload: ExperimentSuiteRequest,
  onEvent: (event: TrainingProgressEvent) => void
): Promise<ExperimentSuiteResult> {
  const res = await fetch('/api/experiments/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok || !res.body) {
    throw new Error('Failed to start experiment training stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: ExperimentSuiteResult | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';

    for (const chunk of chunks) {
      const line = chunk
        .split('\n')
        .find((l) => l.startsWith('data: '));
      if (!line) continue;

      const parsed = JSON.parse(line.slice(6)) as TrainingProgressEvent & { type: string };
      if (parsed.type === 'error') {
        throw new Error(parsed.error || 'Experiment training failed.');
      }
      if (parsed.type === 'complete' && parsed.result) {
        finalResult = parsed.result;
      }
      onEvent(parsed);
    }
  }

  if (!finalResult) {
    throw new Error('Training stream ended before final evaluation result arrived.');
  }
  return finalResult;
}
