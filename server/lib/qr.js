import QRCode from 'qrcode';

export function getPublicUrl(slug) {
  const baseUrl = process.env.APP_URL || 'http://localhost:5173';
  const parsed = new URL(baseUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('APP_URL must use http or https.');
  }
  return `${parsed.origin}/event/${encodeURIComponent(slug)}`;
}

export async function makeQrPng(url) {
  return QRCode.toBuffer(url, { type: 'png', width: 720, margin: 2, errorCorrectionLevel: 'H' });
}

export async function makeQrSvg(url) {
  return QRCode.toString(url, { type: 'svg', width: 720, margin: 2, errorCorrectionLevel: 'H' });
}
