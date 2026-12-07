import type { IncomingAttachment } from './engine.ts';

export interface ParsedEml {
  messageId: string;
  senderName: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  receivedAt: string;
  bodyText: string;
  bodyHtml?: string;
  attachments: IncomingAttachment[];
}

function decodeRfc2047(input: string): string {
  return input.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_m, charset: string, enc: string, payload: string) => {
    try {
      const upper = enc.toUpperCase();
      if (upper === 'B') {
        const buf = Buffer.from(payload, 'base64');
        return buf.toString(charset.toLowerCase().includes('iso-8859') ? 'latin1' : 'utf8');
      }
      if (upper === 'Q') {
        const cleaned = payload.replace(/_/g, ' ');
        const bytes: number[] = [];
        for (let i = 0; i < cleaned.length; i++) {
          if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
            bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
            i += 2;
          } else {
            bytes.push(cleaned.charCodeAt(i));
          }
        }
        return Buffer.from(bytes).toString(
          charset.toLowerCase().includes('iso-8859') ? 'latin1' : 'utf8'
        );
      }
    } catch {
      return payload;
    }
    return payload;
  });
}

function decodeQuotedPrintable(raw: string): Buffer {
  const unfolded = raw.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (unfolded[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function parseHeaders(headerBlock: string): Record<string, string> {
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, ' ');
  const headers: Record<string, string> = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim();
      headers[key] = val;
    }
  }
  return headers;
}

function extractAddress(rawHeader: string): { name: string; email: string } {
  const decoded = decodeRfc2047(rawHeader || '');
  const matchAngle = decoded.match(/^(.*?)<([^>]+@[^>]+)>/);
  if (matchAngle) {
    return {
      name: matchAngle[1].replace(/^["'\s]+|["'\s]+$/g, ''),
      email: matchAngle[2].trim().toLowerCase(),
    };
  }
  const matchPlain = decoded.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (matchPlain) {
    return { name: '', email: matchPlain[1].toLowerCase() };
  }
  return { name: decoded.trim(), email: 'expediteur@inconnu.local' };
}

function extractParam(headerVal: string, paramName: string): string {
  const regex = new RegExp(`${paramName}\\*?=(?:"([^"]+)"|([^;\\s]+))`, 'i');
  const m = headerVal.match(regex);
  if (!m) return '';
  let val = (m[1] || m[2] || '').trim();
  if (val.toLowerCase().startsWith("utf-8''")) {
    try {
      val = decodeURIComponent(val.slice(7));
    } catch {
      // keep raw
    }
  }
  return decodeRfc2047(val);
}

function splitHeaderAndBody(rawPart: string): { headers: Record<string, string>; body: string } {
  const match = rawPart.match(/\r?\n\r?\n/);
  if (!match || match.index === undefined) {
    return { headers: {}, body: rawPart };
  }
  const headerBlock = rawPart.slice(0, match.index);
  const body = rawPart.slice(match.index + match[0].length);
  return { headers: parseHeaders(headerBlock), body };
}

function parseMimeEntity(
  headers: Record<string, string>,
  body: string,
  state: { text: string; html: string; attachments: IncomingAttachment[] }
): void {
  const contentType = headers['content-type'] || 'text/plain';
  const transferEncoding = (headers['content-transfer-encoding'] || '').toLowerCase();
  const disposition = headers['content-disposition'] || '';

  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (contentType.toLowerCase().includes('multipart/') && boundaryMatch) {
    const boundary = boundaryMatch[1] || boundaryMatch[2];
    const parts = body.split(`--${boundary}`);
    for (let i = 1; i < parts.length; i++) {
      let part = parts[i];
      if (part.startsWith('--')) break;
      part = part.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
      if (!part.trim()) continue;
      const parsed = splitHeaderAndBody(part);
      parseMimeEntity(parsed.headers, parsed.body, state);
    }
    return;
  }

  let decodedBuffer: Buffer;
  if (transferEncoding.includes('base64')) {
    decodedBuffer = Buffer.from(body.replace(/\s+/g, ''), 'base64');
  } else if (transferEncoding.includes('quoted-printable')) {
    decodedBuffer = decodeQuotedPrintable(body);
  } else {
    decodedBuffer = Buffer.from(body, 'utf8');
  }

  const filename =
    extractParam(disposition, 'filename') || extractParam(contentType, 'name');
  const isAttachment =
    disposition.toLowerCase().includes('attachment') || Boolean(filename);

  const mimeBase = contentType.split(';')[0].trim().toLowerCase();

  if (isAttachment && filename) {
    state.attachments.push({
      filename,
      contentType: mimeBase || 'application/octet-stream',
      contentBase64: decodedBuffer.toString('base64'),
    });
    return;
  }

  if (mimeBase === 'text/plain' && !state.text) {
    state.text = decodedBuffer.toString('utf8');
  } else if (mimeBase === 'text/html' && !state.html) {
    state.html = decodedBuffer.toString('utf8');
  }
}

export function parseRawEml(rawBuffer: Buffer, fallbackFilename: string): ParsedEml {
  const rawText = rawBuffer.toString('latin1');
  const { headers, body } = splitHeaderAndBody(rawText);

  const from = extractAddress(headers['from'] || '');
  const to = extractAddress(headers['to'] || '');
  const subject = decodeRfc2047(headers['subject'] || fallbackFilename.replace(/\.eml$/i, '') || '(Sans objet)');
  const messageId = (headers['message-id'] || '').replace(/[<>]/g, '').trim();

  let receivedAt = new Date().toISOString();
  if (headers['date']) {
    const parsedDate = new Date(headers['date']);
    if (!Number.isNaN(parsedDate.getTime())) {
      receivedAt = parsedDate.toISOString();
    }
  }

  const state = { text: '', html: '', attachments: [] as IncomingAttachment[] };
  parseMimeEntity(headers, body, state);

  return {
    messageId,
    senderName: from.name,
    senderEmail: from.email,
    recipientEmail: to.email === 'expediteur@inconnu.local' ? '' : to.email,
    subject,
    receivedAt,
    bodyText: state.text || state.html.replace(/<[^>]+>/g, ' ').trim(),
    bodyHtml: state.html || undefined,
    attachments: state.attachments,
  };
}
