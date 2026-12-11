import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('Express API Integration', () => {
  it('returns health status and built-in datasets', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean };
    expect(health.ok).toBe(true);

    const dsRes = await fetch(`${baseUrl}/api/datasets`);
    expect(dsRes.status).toBe(200);
    const dsData = (await dsRes.json()) as { datasets: { id: string }[] };
    expect(dsData.datasets.map((d) => d.id)).toEqual([
      'clinical_cardio_risk',
      'credit_default_risk',
      'telecom_customer_churn',
    ]);
  });

  it('preprocesses and executes full experiment suite via API', async () => {
    const expRes = await fetch(`${baseUrl}/api/experiments/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        datasetId: 'telecom_customer_churn',
        preprocessing: {
          targetColumn: 'churn',
          trainRatio: 0.6,
          valRatio: 0.2,
          testRatio: 0.2,
          scalerType: 'standard',
          numericImputeStrategy: 'median',
          removeDuplicates: true,
          seed: 42,
        },
        hyperparams: {
          hiddenLayers: [64, 32],
          activation: 'relu',
          learningRate: 0.0025,
          epochs: 50,
          batchSize: 32,
          dropoutRate: 0.35,
          l2Lambda: 0.02,
          patience: 8,
          minDelta: 0.002,
          seed: 42,
        },
        selectedExperiments: ['baseline', 'dropout', 'l2', 'early_stopping'],
      }),
    });

    expect(expRes.status).toBe(200);
    const body = (await expRes.json()) as {
      result: {
        models: { id: string; testMetrics: { accuracy: number } }[];
        bestModel: { modelId: string };
        preprocessingReport: { splitSummary: { duplicatesRemoved: number } };
      };
    };

    expect(body.result.models).toHaveLength(4);
    expect(body.result.preprocessingReport.splitSummary.duplicatesRemoved).toBe(16);
    expect(body.result.bestModel.modelId).toBeTruthy();
  });
});
