import { extractClientIp } from '../../src/lib/ai-server.ts';
import { handleErpSyncRequest } from '../../src/lib/erp-server.ts';

export const maxDuration = 60;

interface VercelLikeRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  setHeader: (name: string, value: string) => void;
  json: (payload: Record<string, unknown>) => void;
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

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
}
