export interface AiImageAttachment {
  id: string;
  name: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export const MAX_AI_IMAGE_DIMENSION = 1024;
export const MAX_AI_IMAGES = 4;
const JPEG_QUALITY = 0.85;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('画像の読み込みに失敗しました。'));
    img.src = src;
  });
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('画像データの読み込みに失敗しました。'));
      }
    };
    reader.onerror = () => reject(new Error('画像データの読み込みに失敗しました。'));
    reader.readAsDataURL(blob);
  });
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Resizes an image file/blob so that its longer edge is at most `maxDimension` px (default 1024px)
 * and encodes it for multimodal LLM requests to keep free-tier token usage low.
 */
export async function prepareAiImage(
  file: Blob,
  fileName = 'image.png',
  maxDimension: number = MAX_AI_IMAGE_DIMENSION
): Promise<AiImageAttachment> {
  if (!file.type.startsWith('image/')) {
    throw new Error(`画像ファイルを選択してください（${fileName}）`);
  }

  const sourceDataUrl = await readBlobAsDataUrl(file);
  const img = await loadImageElement(sourceDataUrl);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;

  if (srcWidth <= 0 || srcHeight <= 0) {
    throw new Error(`画像サイズを取得できませんでした（${fileName}）`);
  }

  const longerEdge = Math.max(srcWidth, srcHeight);
  const scale = longerEdge > maxDimension ? maxDimension / longerEdge : 1;
  const targetWidth = Math.max(1, Math.round(srcWidth * scale));
  const targetHeight = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('画像処理用Canvasの初期化に失敗しました。');
  }

  const isSourceJpeg = file.type === 'image/jpeg' || file.type === 'image/jpg';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  let mimeType: 'image/jpeg' | 'image/png' = 'image/jpeg';
  let dataUrl: string;

  if (!isSourceJpeg) {
    // Try preserving PNG first so transparent diagrams with light or dark lines remain intact
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    const pngDataUrl = canvas.toDataURL('image/png');
    const pngBase64 = pngDataUrl.slice(pngDataUrl.indexOf(',') + 1);
    if (estimateBase64Bytes(pngBase64) <= 600 * 1024) {
      mimeType = 'image/png';
      dataUrl = pngDataUrl;
    } else {
      ctx.clearRect(0, 0, targetWidth, targetHeight);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
      mimeType = 'image/jpeg';
      dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    }
  } else {
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    mimeType = 'image/jpeg';
    dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  }
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';

  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: fileName,
    mimeType,
    base64,
    dataUrl,
    width: targetWidth,
    height: targetHeight,
    sizeBytes: estimateBase64Bytes(base64),
  };
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
