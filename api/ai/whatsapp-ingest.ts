import { extractClientIp } from '../../src/lib/ai-server.ts';
import { parseLooseWhatsappIngestBody } from '../../src/lib/whatsapp-batch.ts';
import { handleWhatsappIngestRequest } from '../../src/lib/whatsapp-server.ts';

interface VercelLikeRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
  readableEnded?: boolean;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  socket?: { remoteAddress?: string };
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  setHeader: (name: string, value: string) => void;
  json: (payload: Record<string, unknown>) => void;
}

export const config = {
  api: {
    bodyParser: false,
  },
};

function readRawRequestStream(req: VercelLikeRequest, maxBytes = 48 * 1024): Promise<string> {
  if (typeof req.on !== 'function' || req.readableEnded) {
    return Promise.resolve('');
  }
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const done = (value: string) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => done(Buffer.concat(chunks).toString('utf8')), 3000);
    req.on!('data', (chunk: unknown) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      total += buf.length;
      if (total <= maxBytes) chunks.push(buf);
    });
    req.on!('end', () => {
      clearTimeout(timer);
      done(Buffer.concat(chunks).toString('utf8'));
    });
    req.on!('error', () => {
      clearTimeout(timer);
      done('');
    });
  });
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  let rawPayload: unknown;
  try {
    rawPayload = req.body;
  } catch {
    rawPayload = undefined;
  }

  if (rawPayload === undefined || rawPayload === null || rawPayload === '') {
    const rawText = await readRawRequestStream(req);
    if (rawText) rawPayload = rawText;
  }

  let parsedBody: unknown = parseLooseWhatsappIngestBody(rawPayload);
  if (!parsedBody && req.query && (req.query.text || req.query.bigText || req.query.textLines)) {
    parsedBody = req.query;
  }
  if (!parsedBody) {
    res.status(400).json({ error: 'Invalid or empty notification payload.' });
    return;
  }

  const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
  const result = await handleWhatsappIngestRequest({
    headers: req.headers,
    body: parsedBody,
    clientIp,
  });

  if (result.headers) {
    for (const [k, v] of Object.entries(result.headers)) {
      res.setHeader(k, v);
    }
  }
  res.status(result.status).json(result.body);
}
