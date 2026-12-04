/**
 * 水印贴纸存储:IndexedDB 'watermark-sticker' store。
 *
 * 为什么不放 localStorage:贴纸是用户上传的原图 dataURL(上限 2MB),
 * 存 settings 里会让整份设置 JSON 轻易超出 localStorage 配额,导致
 * 之后的设置(含新增画师串)全部静默保存失败。这里以 stickerId 为键独立存。
 */
import { tx } from './history';

export interface WatermarkStickerRecord {
  id: string;
  dataUrl: string;
}

export async function saveWatermarkSticker(id: string, dataUrl: string): Promise<void> {
  await tx('watermark-sticker', 'readwrite', s => s.put({ id, dataUrl } satisfies WatermarkStickerRecord));
}

export async function listWatermarkStickers(): Promise<Record<string, string>> {
  const all = await tx<WatermarkStickerRecord[]>('watermark-sticker', 'readonly', s => s.getAll());
  const out: Record<string, string> = {};
  for (const rec of all) out[rec.id] = rec.dataUrl;
  return out;
}

export async function deleteWatermarkSticker(id: string): Promise<void> {
  await tx('watermark-sticker', 'readwrite', s => s.delete(id));
}
