import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractClientIp,
  handleAiChatRequest,
  handleAiStatusRequest,
} from './src/lib/ai-server.ts';
import {
  handleSettingsRequest,
  loadServerAppSettings,
} from './src/lib/settings-server.ts';
import {
  handleWhatsappIngestRequest,
  handleWhatsappProcessRequest,
} from './src/lib/whatsapp-server.ts';
import { handleRagSyncRequest } from './src/lib/rag-server.ts';
import {
  handleErpLatestRequest,
  handleErpSyncRequest,
} from './src/lib/erp-server.ts';
import { handleAiKeyDiagnosticsRequest } from './src/lib/ai-key-diagnostics.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // MacroDroid often inserts raw newlines inside JSON strings; parse ingest before strict express.json()
  app.post(
    '/api/ai/whatsapp-ingest',
    express.text({ type: ['text/*', 'application/json'], limit: '48kb' }),
    express.urlencoded({ extended: true, limit: '48kb' }),
    async (req: Request, res: Response) => {
      const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
      const result = await handleWhatsappIngestRequest({
        headers: req.headers,
        body: req.body,
        clientIp,
      });
      if (result.headers) {
        for (const [k, v] of Object.entries(result.headers)) {
          res.setHeader(k, v);
        }
      }
      res.status(result.status).json(result.body);
    }
  );

  app.use(express.json({ limit: '48kb' }));

  app.get('/api/ai/status', (_req: Request, res: Response) => {
    const result = handleAiStatusRequest();
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    res.status(result.status).json(result.body);
  });

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
    const { settings } = await loadServerAppSettings();
    const result = await handleAiChatRequest({
      headers: req.headers,
      body: req.body,
      clientIp,
      settings,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    res.status(result.status).json(result.body);
  });

  const settingsHandler = async (req: Request, res: Response) => {
    const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
    const result = await handleSettingsRequest({
      method: req.method,
      headers: req.headers,
      body: req.body,
      clientIp,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    res.status(result.status).json(result.body);
  };
  app.get('/api/ai/settings', settingsHandler);
  app.put('/api/ai/settings', settingsHandler);
  app.post('/api/ai/settings', settingsHandler);

  const processHandler = async (req: Request, res: Response) => {
    const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
    const result = await handleWhatsappProcessRequest({
      headers: req.headers,
      clientIp,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    res.status(result.status).json(result.body);
  };
  app.get('/api/ai/whatsapp-process', processHandler);
  app.post('/api/ai/whatsapp-process', processHandler);

  const ragSyncHandler = async (req: Request, res: Response) => {
    const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
    const result = await handleRagSyncRequest({
      method: req.method,
      headers: req.headers,
      clientIp,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    res.status(result.status).json(result.body);
  };
  app.get('/api/ai/rag-sync', ragSyncHandler);
  app.post('/api/ai/rag-sync', ragSyncHandler);

  const erpSyncHandler = async (req: Request, res: Response) => {
    const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
    const bodyObj =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : undefined;
    const result = await handleErpSyncRequest({
      headers: req.headers,
      clientIp,
      manualPins: bodyObj?.manualPins,
      action: typeof bodyObj?.action === 'string' ? bodyObj.action : undefined,
      snapshotId: typeof bodyObj?.snapshotId === 'string' ? bodyObj.snapshotId : undefined,
      projectName: typeof bodyObj?.projectName === 'string' ? bodyObj.projectName : undefined,
      slotHint: typeof bodyObj?.slotHint === 'number' ? bodyObj.slotHint : undefined,
      siteAnalyses: bodyObj?.siteAnalyses,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    res.status(result.status).json(result.body);
  };
  app.get('/api/erp/sync', erpSyncHandler);
  app.post('/api/erp/sync', erpSyncHandler);

  app.get('/api/erp/latest', async (req: Request, res: Response) => {
    const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
    const result = await handleErpLatestRequest({
      headers: req.headers,
      clientIp,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    res.status(result.status).json(result.body);
  });

  const keyDiagHandler = async (req: Request, res: Response) => {
    const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
    const result = await handleAiKeyDiagnosticsRequest({
      method: req.method,
      headers: req.headers,
      clientIp,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    res.status(result.status).json(result.body);
  };
  app.get('/api/ai/key-diagnostics', keyDiagHandler);
  app.post('/api/ai/key-diagnostics', keyDiagHandler);

  if (!isProduction) {
    // Dynamically import Vite only in local development; production uses static dist/ or Vercel CDN + /api/* functions
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JCG PM Command server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
