import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { parseCsvContent } from '../src/ml/csvParser';
import { runExperimentSuite } from '../src/ml/experimentRunner';
import { inferColumnTypes, LeakFreePreprocessor } from '../src/ml/preprocessor';
import type { ExperimentSuiteRequest, PreprocessingConfig } from '../src/ml/types';
import { listBuiltinDatasets, loadBuiltinCsv } from './datasetRegistry';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/datasets', (_req, res) => {
    try {
      const datasets = listBuiltinDatasets();
      res.json({ datasets });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/datasets/inspect', (req, res) => {
    try {
      const { csvContent, name, targetColumn } = req.body as {
        csvContent: string;
        name?: string;
        targetColumn?: string;
      };
      if (!csvContent || typeof csvContent !== 'string') {
        res.status(400).json({ error: 'csvContent is required.' });
        return;
      }
      const parsed = parseCsvContent(csvContent);
      const resolvedTarget =
        targetColumn && parsed.headers.includes(targetColumn)
          ? targetColumn
          : parsed.headers[parsed.headers.length - 1];
      const columnStats = inferColumnTypes(parsed.headers, parsed.rows, resolvedTarget);

      res.json({
        descriptor: {
          id: 'custom_upload',
          name: name || 'Uploaded CSV Dataset',
          description: `Custom uploaded CSV with ${parsed.rows.length} rows and ${parsed.headers.length} columns.`,
          filename: name || 'custom.csv',
          defaultTargetColumn: resolvedTarget,
          headers: parsed.headers,
          rowCount: parsed.rows.length,
          columnStats,
          previewRows: parsed.rows.slice(0, 8),
        },
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/preprocess', (req, res) => {
    try {
      const { datasetId, csvContent, preprocessing } = req.body as {
        datasetId: string;
        csvContent?: string;
        preprocessing: PreprocessingConfig;
      };

      const rawCsv = csvContent || loadBuiltinCsv(datasetId).csvContent;
      const parsed = parseCsvContent(rawCsv);
      const preprocessor = new LeakFreePreprocessor(preprocessing);
      const result = preprocessor.fitTransform(parsed.headers, parsed.rows);
      res.json({ report: result.report });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/experiments/run', async (req, res) => {
    try {
      const body = req.body as ExperimentSuiteRequest;
      let csvContent = body.csvContent;
      let datasetName = body.datasetName || body.datasetId;

      if (!csvContent) {
        const loaded = loadBuiltinCsv(body.datasetId);
        csvContent = loaded.csvContent;
        datasetName = loaded.descriptor.name;
      }

      const result = await runExperimentSuite({
        datasetId: body.datasetId,
        datasetName,
        csvContent,
        preprocessing: body.preprocessing,
        hyperparams: body.hyperparams,
        selectedExperiments: body.selectedExperiments,
      });

      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/experiments/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const body = req.body as ExperimentSuiteRequest;
      let csvContent = body.csvContent;
      let datasetName = body.datasetName || body.datasetId;

      if (!csvContent) {
        const loaded = loadBuiltinCsv(body.datasetId);
        csvContent = loaded.csvContent;
        datasetName = loaded.descriptor.name;
      }

      const result = await runExperimentSuite({
        datasetId: body.datasetId,
        datasetName,
        csvContent,
        preprocessing: body.preprocessing,
        hyperparams: body.hyperparams,
        selectedExperiments: body.selectedExperiments,
        onProgress: (event) => {
          sendEvent(event);
        },
      });

      if (!res.writableEnded) {
        sendEvent({ type: 'done', runId: result.runId });
        res.end();
      }
    } catch (err) {
      sendEvent({ type: 'error', error: (err as Error).message });
      res.end();
    }
  });

  // Serve built frontend in production if dist/ exists
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}
