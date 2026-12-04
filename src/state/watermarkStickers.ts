/**
 * 水印贴纸内存缓存:正文 dataURL 存在 IndexedDB(src/storage/watermarkStickers.ts),
 * 这里维护 stickerId → dataURL 的响应式映射,渲染、导出时直接取。
 *
 * 为什么要拆开:贴纸是用户上传的原图,放进 settings 会让整份设置 JSON 撑爆
 * localStorage 配额,导致之后所有设置(含新增画师串)静默保存失败。
 */
import { reactive } from 'vue';

import { deleteWatermarkSticker, listWatermarkStickers, saveWatermarkSticker } from '@/storage/watermarkStickers';

/** 已加载的贴纸:stickerId → dataURL。 */
export const watermarkStickers = reactive<Record<string, string>>({});

let loadPromise: Promise<void> | null = null;

/** 从 IndexedDB 拉一次全量贴纸(幂等,失败可重试)。 */
export function loadWatermarkStickers(): Promise<void> {
  if (!loadPromise) {
    loadPromise = listWatermarkStickers()
      .then(all => {
        for (const [id, dataUrl] of Object.entries(all)) watermarkStickers[id] = dataUrl;
      })
      .catch(e => {
        console.error('[TagLab] 水印贴纸加载失败', e);
        loadPromise = null;
      });
  }
  return loadPromise;
}

/** 取贴纸 dataURL;未加载或 id 为空时返回空串(调用方按无贴纸处理)。 */
export function stickerUrlOf(id?: string): string {
  return id ? watermarkStickers[id] ?? '' : '';
}

/** 新增/覆盖贴纸:先落 IndexedDB,成功后再更新缓存。 */
export async function addWatermarkSticker(id: string, dataUrl: string): Promise<void> {
  await saveWatermarkSticker(id, dataUrl);
  watermarkStickers[id] = dataUrl;
}

/** 删除贴纸(IndexedDB + 缓存)。 */
export async function removeWatermarkSticker(id: string): Promise<void> {
  if (!id) return;
  await deleteWatermarkSticker(id);
  delete watermarkStickers[id];
}
