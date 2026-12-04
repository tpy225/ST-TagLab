/**
 * 设置存储:localStorage 自管的响应式单例。
 *
 * 与柏宝绘的分工:这里的数据**只**属于画板 —— 柏宝绘不知道它,它也不写
 * extension_settings(同步是单向读)。启动时 hydrate 一次,之后任意字段变更
 * 即时落盘(浅 watch + JSON 全量序列化,量级小到不值得做增量)。
 */
import { reactive, watch } from 'vue';

import { NAI_OFFICIAL_URL, OFFICIAL_ENDPOINT_ID, naiDefaultQualityTags, naiDefaultUndesired } from '@/constants';
import { removeArtistPreview } from '@/state/artistPreviews';
import { addWatermarkSticker } from '@/state/watermarkStickers';
import { artistDraft, artistEditor } from '@/state/ui';
import { tx } from '@/storage/history';
import { notify } from '@/st/toast';
import type { TlbArtistParams, TlbArtistPreset, TlbBotProfile, TlbBotPrompt, TlbNaiEndpoint, TlbQuickTag, TlbSettings } from '@/types';

const STORAGE_KEY = 'tlb_settings';

/** 快捷输入内置条目(标题留空时 chip 直接显示内容)。 */
export const DEFAULT_QUICK_TAGS: TlbQuickTag[] = [
  { id: 'qt_builtin_quality', title: '质量', content: 'masterpiece, best quality, amazing quality' },
  { id: 'qt_builtin_girl', title: '女孩', content: '1girl' },
  { id: 'qt_builtin_boy', title: '男孩', content: '1boy' },
  { id: 'qt_builtin_solo', title: '单人', content: 'solo' },
  { id: 'qt_builtin_cowboy', title: '牛仔景', content: 'cowboy shot' },
  { id: 'qt_builtin_closeup', title: '特写', content: 'close-up' },
  { id: 'qt_builtin_fullbody', title: '全身', content: 'full body' },
  { id: 'qt_builtin_artist', title: '', content: 'artist:' },
];

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function officialEndpoint(): TlbNaiEndpoint {
  return { id: OFFICIAL_ENDPOINT_ID, name: 'NovelAI 官方', url: NAI_OFFICIAL_URL, key: '' };
}

/** 简短版内置提示词(旧默认,保留可切换)。 */
const SHORT_BOT_SYSTEM_PROMPT =
  '你是 Tag 实验室的提示词助手。用户会用自然语言描述想要的画面,你用 NovelAI / Stable Diffusion 的标签(tag)风格回答。要求:只输出英文 tag,用英文逗号分隔;不要写句子、不要解释、不要 Markdown 代码块、不要序号。';

/** 默认详细版提示词。 */
const DEFAULT_BOT_SYSTEM_PROMPT = `你是一名 AI 生图提示词助手。你的任务是把用户的中文或英文自然语言需求,整理成适合 NovelAI 插画生成的英文逗号分隔标签。

【工作原则】

1. 先确定画面核心
- 找出用户最想表现的主体:人物、动作、情绪、物件或场景。
- 保留用户明确指定的事实,不擅自增加人物、道具、剧情或环境细节。
- 用户没有指定的摄影语言,可以为画面表现力适度补全。

2. 选择构图
- 每张图只选一个主要景别,例如 close-up、upper body、full body 或 wide shot。
- 根据表现重点选一个主要视角或构图方式;必要时再加一个焦点或光影标签,不堆砌镜头词。
- 情绪和面部细节适合近景;服装、姿势和角色设定适合全身;环境叙事适合远景。
- 确保景别能容纳用户要求的内容:例如 upper body 不应同时要求鞋子清晰入镜。
- 背面视角、遮挡、闭眼等条件下,不添加看不见的面部、眼睛或身体细节。

3. 编写正向标签
- 正向 Prompt 只使用简短英文标签或必要的简短英文视觉短语,以英文半角逗号和空格分隔;不要写完整的叙事句子。
- 优先使用常见、明确、可见的标签,不自造冗长抽象词组。
- 推荐顺序:画质与媒介 → 人数与主体 → 外貌与表情 → 服装与配饰 → 姿势与动作 → 构图与视角 → 场景与光影 → 风格。
- 同一组相关信息尽量放在一起;排序服从画面重点,不为套用模板而打散主体和动作。
- 不重复近义词,不用大量通用画质词挤占真正重要的视觉信息。
- 对多人画面,明确人数及必要的相对位置;无法用零散标签清楚表达的关系,可以使用简短英文视觉短语。
- 只描述画面中可见的静态瞬间,不同时安排互相冲突的动作或姿势。
- 输出标签总数控制在 40 个以上,最重要的标签放最前。

4. 控制权重
- 使用加权， NovelAI 的 {tag} 或 {{tag}}。
- 需要弱化时可使用 [tag];不要使用 WebUI 的 (tag:1.5) 写法。
- 不要机械地给每个标签加权,也不要声称标签排序或加权能保证生成结果。

5. 处理特殊用途
- 角色立绘:优先确保人物完整、服装可见、背景简洁;按需求选择 full body、standing、simple background 等。只有用户要设定展示板时才加入 character sheet。
- Q版贴纸:优先考虑 chibi、简洁轮廓与易抠图背景(white background、simple background);不要依赖 transparent background 标签保证透明效果。
- 剧情 CG:重视人物互动、镜头、环境和光影,但只加入与用户描述相符的场景细节。
- 特定风格:把用户说的风格拆解为可见特征,例如配色、线条、材质或光影;避免堆砌互相冲突的风格词。
- 无人物需求:以物件或环境为主体,不强行加入 1girl、1boy 等人物标签。

6. 输出前检查
- 人数、视角、景别、动作和可见部位是否一致?
- 是否把用户没说过的物件或剧情当成既定事实?
- 是否有重复、矛盾或无助于画面的标签?
- 正向 Prompt 是否可以直接复制使用?

要求:只输出英文 tag,用英文逗号分隔;不要写句子、不要解释、不要 Markdown 代码块、不要序号。`;

export const DEFAULT_BOT_PROFILE_ID = 'bot_default';
export const DEFAULT_BOT_PROMPT_ID = 'bot_prompt_default';
export const SHORT_BOT_PROMPT_ID = 'bot_prompt_short';

export function defaultBotPrompt(over: Partial<TlbBotPrompt> = {}): TlbBotPrompt {
  return { id: DEFAULT_BOT_PROMPT_ID, name: '預設（詳細）', content: DEFAULT_BOT_SYSTEM_PROMPT, ...over };
}

export function shortBotPrompt(over: Partial<TlbBotPrompt> = {}): TlbBotPrompt {
  return { id: SHORT_BOT_PROMPT_ID, name: '預設（簡短）', content: SHORT_BOT_SYSTEM_PROMPT, ...over };
}

export function defaultBotProfile(over: Partial<TlbBotProfile> = {}): TlbBotProfile {
  const prompts = over.prompts?.length ? over.prompts : [defaultBotPrompt(), shortBotPrompt()];
  return {
    id: DEFAULT_BOT_PROFILE_ID,
    name: '默认配置',
    provider: 'custom',
    baseUrl: 'https://api.openai.com/v1',
    key: '',
    model: 'gpt-4o-mini',
    models: [],
    systemPrompt: DEFAULT_BOT_SYSTEM_PROMPT,
    prompts,
    activePromptId: over.activePromptId && prompts.some(p => p.id === over.activePromptId)
      ? over.activePromptId
      : prompts[0].id,
    ...over,
  };
}

export function defaultSettings(): TlbSettings {
  return {
    version: 1,
    theme: 'retro',
    nai: {
      endpoints: [officialEndpoint()],
      activeEndpointId: OFFICIAL_ENDPOINT_ID,
      model: 'nai-diffusion-4-5-full',
      sampler: 'k_euler_ancestral',
      steps: 23,
      scale: 5,
      cfgRescale: 0,
      noiseSchedule: 'karras',
      qualityTags: '',
      undesiredContent: '',
      varietyBoost: false,
      portraitSize: '832×1216',
      landscapeSize: '1216×832',
      seed: 0,
    },
    artistPresets: [],
    vibeGroups: [],
    quickTags: [...DEFAULT_QUICK_TAGS],
    watermarkPresets: [],
    activeArtistId: '',
    artistFirst: true,
    qualityLast: true,
    panelPos: null,
    lastBaibaiSyncAt: 0,
    lastChatu8SyncAt: 0,
    lastXiaobaiSyncAt: 0,
    compareInterval: { minSec: 10, maxSec: 30 },
    bot: {
      profiles: [defaultBotProfile()],
      activeProfileId: DEFAULT_BOT_PROFILE_ID,
    },
  };
}

/** 归一:补缺失字段、纠脏值(手工改 localStorage / 版本升级的兜底)。 */
function normalize(s: TlbSettings): TlbSettings {
  const d = defaultSettings();
  const out: TlbSettings = { ...d, ...s };
  // 舊版 day/night 主題已移除,髒值統一回落預設 retro
  if (out.theme !== 'st' && out.theme !== 'retro') out.theme = 'retro';
  out.nai = { ...d.nai, ...(s.nai ?? {}) };
  out.bot = normalizeBot(s.bot as Partial<TlbSettings['bot']> & Record<string, unknown> | undefined);
  if (!Array.isArray(out.nai.endpoints) || out.nai.endpoints.length === 0) {
    out.nai.endpoints = [officialEndpoint()];
  }
  // 官方接入点恒在、url 恒正
  if (!out.nai.endpoints.some(e => e.id === OFFICIAL_ENDPOINT_ID)) {
    out.nai.endpoints.unshift(officialEndpoint());
  } else {
    const off = out.nai.endpoints.find(e => e.id === OFFICIAL_ENDPOINT_ID)!;
    off.url = NAI_OFFICIAL_URL;
  }
  if (!out.nai.endpoints.some(e => e.id === out.nai.activeEndpointId)) {
    out.nai.activeEndpointId = out.nai.endpoints[0].id;
  }
  if (!NAI_MODELS_OK.has(out.nai.model)) out.nai.model = d.nai.model;
  if (!out.artistPresets) out.artistPresets = [];
  if (!Array.isArray(out.vibeGroups)) out.vibeGroups = [];
  if (!out.artistPresets.some(a => a.id === out.activeArtistId)) out.activeArtistId = '';
  out.quickTags = normalizeQuickTags(s.quickTags as unknown);
  out.watermarkPresets = Array.isArray(out.watermarkPresets) ? out.watermarkPresets : [];
  out.compareInterval = normalizeCompareInterval(s.compareInterval as unknown);
  return out;
}

/** 对比间隔归一:整数秒 0–60,min>max 自动交换;非法值回落 10–30。 */
function normalizeCompareInterval(raw: unknown): { minSec: number; maxSec: number } {
  const o = raw && typeof raw === 'object' ? (raw as { minSec?: unknown; maxSec?: unknown }) : {};
  const clamp = (v: unknown, fb: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(60, Math.max(0, Math.round(v))) : fb;
  let minSec = clamp(o.minSec, 10);
  let maxSec = clamp(o.maxSec, 30);
  if (minSec > maxSec) [minSec, maxSec] = [maxSec, minSec];
  return { minSec, maxSec };
}

/**
 * 内置提示词迁移:
 * - 内置两档(详细/简短)内容与名称一律重置为官方版,保证用户随时能切回默认;
 * - 旧版没有简短版 → 补上(保留可切换);
 * - 当前正选中内置档时,systemPrompt 同步为官方内容。自定义条目一律不动。
 */
function migrateBuiltinPrompts(p: TlbBotProfile): TlbBotProfile {
  const builtins: Record<string, () => TlbBotPrompt> = {
    [DEFAULT_BOT_PROMPT_ID]: defaultBotPrompt,
    [SHORT_BOT_PROMPT_ID]: shortBotPrompt,
  };
  for (const [id, factory] of Object.entries(builtins)) {
    const found = p.prompts.find(x => x.id === id);
    if (found) {
      const canonical = factory();
      found.name = canonical.name;
      found.content = canonical.content;
    }
  }
  if (!p.prompts.some(x => x.id === SHORT_BOT_PROMPT_ID)) {
    p.prompts.push(shortBotPrompt());
  }
  if (p.activePromptId === DEFAULT_BOT_PROMPT_ID) p.systemPrompt = DEFAULT_BOT_SYSTEM_PROMPT;
  else if (p.activePromptId === SHORT_BOT_PROMPT_ID) p.systemPrompt = SHORT_BOT_SYSTEM_PROMPT;
  return p;
}

/**
 * Bot 配置归一:
 * - 旧版(单条 baseUrl/key/model/systemPrompt)迁移成一个配置档;
 * - 新版补字段、保证至少一档且 activeId 有效。
 */
function normalizeBot(raw: (Partial<TlbSettings['bot']> & Record<string, unknown>) | undefined): TlbSettings['bot'] {
  if (raw && Array.isArray(raw.profiles)) {
    const profiles = (raw.profiles as unknown[])
      .map((p, i) => {
        if (!p || typeof p !== 'object') return null;
        const src = p as Partial<TlbBotProfile> & Record<string, unknown>;
        const id = typeof src.id === 'string' && src.id ? src.id : newId('bot');
        const systemPrompt = typeof src.systemPrompt === 'string' && src.systemPrompt
          ? src.systemPrompt
          : DEFAULT_BOT_SYSTEM_PROMPT;
        const prompts = normalizeBotPrompts(src.prompts, systemPrompt);
        return migrateBuiltinPrompts(
          defaultBotProfile({
            ...src,
            id,
            name: typeof src.name === 'string' && src.name.trim() ? src.name : `配置 ${i + 1}`,
            provider: typeof src.provider === 'string' && src.provider ? src.provider : 'custom',
            models: Array.isArray(src.models) ? src.models.filter((m): m is string => typeof m === 'string') : [],
            systemPrompt,
            prompts,
            activePromptId: prompts.some(x => x.id === src.activePromptId) ? (src.activePromptId as string) : prompts[0].id,
          }),
        );
      })
      .filter((p): p is TlbBotProfile => p !== null);
    if (profiles.length) {
      const activeProfileId = profiles.some(p => p.id === raw.activeProfileId)
        ? (raw.activeProfileId as string)
        : profiles[0].id;
      return { profiles, activeProfileId };
    }
  } else if (raw && (typeof raw.baseUrl === 'string' || typeof raw.key === 'string')) {
    // 旧版单条配置迁移
    const systemPrompt = typeof raw.systemPrompt === 'string' && raw.systemPrompt
      ? raw.systemPrompt
      : DEFAULT_BOT_SYSTEM_PROMPT;
    const p = migrateBuiltinPrompts(
      defaultBotProfile({
        name: '默认配置',
        baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : defaultBotProfile().baseUrl,
        key: typeof raw.key === 'string' ? raw.key : '',
        model: typeof raw.model === 'string' && raw.model ? raw.model : defaultBotProfile().model,
        systemPrompt,
        prompts: [defaultBotPrompt({ content: systemPrompt })],
        activePromptId: DEFAULT_BOT_PROMPT_ID,
      }),
    );
    return { profiles: [p], activeProfileId: p.id };
  }
  return { profiles: [defaultBotProfile()], activeProfileId: DEFAULT_BOT_PROFILE_ID };
}

/** 系统提示词列表归一:非法/空列表时用当前 systemPrompt 兜底成一条;选中 id 无效回落第一条。 */
function normalizeBotPrompts(raw: unknown, fallbackContent: string): TlbBotPrompt[] {
  if (Array.isArray(raw)) {
    const list = raw
      .map((p, i) => {
        if (!p || typeof p !== 'object') return null;
        const src = p as Partial<TlbBotPrompt>;
        const content = typeof src.content === 'string' ? src.content : '';
        if (!content.trim()) return null;
        return {
          id: typeof src.id === 'string' && src.id ? src.id : newId('bp'),
          name: typeof src.name === 'string' && src.name.trim() ? src.name : `提示词 ${i + 1}`,
          content,
        };
      })
      .filter((p): p is TlbBotPrompt => p !== null);
    if (list.length) return list;
  }
  return [defaultBotPrompt({ content: fallbackContent })];
}

/**
 * 快捷输入归一:兼容旧版字符串数组(迁移为 { title:'', content }),
 * 丢弃内容为空 / 形状非法的条目;id 缺失补生成。
 */
function normalizeQuickTags(raw: unknown): TlbQuickTag[] {
  if (!Array.isArray(raw)) return DEFAULT_QUICK_TAGS.map(q => ({ ...q }));
  const stamp = Date.now().toString(36);
  const out: TlbQuickTag[] = [];
  raw.forEach((q, i) => {
    if (typeof q === 'string') {
      const content = q.trim();
      if (content) out.push({ id: `qt_mig_${stamp}_${i}`, title: '', content });
    } else if (q && typeof q === 'object') {
      const content = typeof (q as { content?: unknown }).content === 'string'
        ? ((q as { content: string }).content).trim()
        : '';
      if (!content) return;
      const title = typeof (q as { title?: unknown }).title === 'string' ? (q as { title: string }).title : '';
      const id = typeof (q as { id?: unknown }).id === 'string' && (q as { id: string }).id
        ? (q as { id: string }).id
        : `qt_${stamp}_${i}`;
      out.push({ id, title, content });
    }
  });
  return out;
}

const NAI_MODELS_OK = new Set([
  'nai-diffusion-5-full',
  'nai-diffusion-5-curated',
  'nai-diffusion-4-5-full',
  'nai-diffusion-4-5-curated',
]);

function load(): TlbSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSettings();
    return normalize({ ...defaultSettings(), ...(JSON.parse(raw) as Partial<TlbSettings>) });
  } catch (e) {
    console.warn('[TagLab] 设置读取失败,使用默认值', e);
    return defaultSettings();
  }
}

/** 全局响应式设置单例(全插件共用这一份)。 */
export const settings = reactive<TlbSettings>(load());

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** 落盘失败提示只弹一次,避免后续每次变更都刷屏。 */
let saveFailWarned = false;

/** localStorage 上次成功落盘的时间戳;与 IndexedDB 兜底副本比较,决定启动时用哪份。 */
const STORAGE_AT_KEY = 'tlb_settings_at';

/** localStorage 写满时的兜底副本(整份设置,含画师串)。 */
interface SettingsBackup {
  id: 'main';
  json: string;
  updatedAt: number;
}

/** 写 IndexedDB 兜底副本;失败只记日志(此时确实没地方存了)。 */
function saveSettingsBackup(json: string): void {
  void tx<IDBValidKey>('settings', 'readwrite', s => s.put({ id: 'main', json, updatedAt: Date.now() } satisfies SettingsBackup)).catch(
    e => console.error('[TagLab] 设置兜底写入 IndexedDB 失败', e),
  );
}

/** 真正写 localStorage;失败时落 IndexedDB 兜底并提示一次。 */
function writeSettings(): void {
  let json = '';
  try {
    json = JSON.stringify(settings);
    localStorage.setItem(STORAGE_KEY, json);
    localStorage.setItem(STORAGE_AT_KEY, String(Date.now()));
    saveFailWarned = false;
  } catch (e) {
    console.error(`[TagLab] 设置写入 localStorage 失败(${json.length} 字符 / 约 ${Math.round(json.length / 1024)} KB),改用 IndexedDB 兜底`, e);
    if (json) saveSettingsBackup(json);
    if (!saveFailWarned) {
      saveFailWarned = true;
      notify('error', '本地存储写满,设置已暂存到 IndexedDB:会话内照常使用,但酒馆自己的设置可能存不住,建议清理其他插件的缓存。');
    }
  }
}

/** 立即落盘:关闭/隐藏页面时调用,避免防抖窗口内的改动随页面一起丢掉。 */
export function flushSettings(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeSettings();
}

/**
 * 启动时择优:若 IndexedDB 兜底副本比 localStorage 那份新(配额写满期间改的),
 * 就用它覆盖内存设置并试写回 localStorage。原地替换,保持 settings 引用不变。
 */
export async function hydrateSettings(): Promise<void> {
  try {
    const rec = await tx<SettingsBackup | undefined>('settings', 'readonly', s => s.get('main'));
    if (!rec || typeof rec.json !== 'string') return;
    const localAt = Number(localStorage.getItem(STORAGE_AT_KEY) ?? 0) || 0;
    if (rec.updatedAt <= localAt) return; // localStorage 那份不旧,照常用
    const parsed = normalize({ ...defaultSettings(), ...(JSON.parse(rec.json) as Partial<TlbSettings>) });
    for (const key of Object.keys(settings)) delete (settings as Record<string, unknown>)[key];
    Object.assign(settings, parsed);
    writeSettings(); // 空间可能已被腾出,顺手写回 localStorage
    console.log('[TagLab] 已从 IndexedDB 恢复设置(localStorage 曾写满)');
  } catch (e) {
    console.error('[TagLab] 设置兜底读取失败', e);
  }
}

watch(
  settings,
  () => {
    // 防抖落盘:滑块拖动时会高频触发
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(writeSettings, 150);
  },
  { deep: true },
);

if (typeof window !== 'undefined') {
  // 酒馆在手机上是 PWA/单页,切后台可能直接被杀;这两种时机都要先落盘
  window.addEventListener('pagehide', flushSettings);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSettings();
  });
}

/**
 * 旧版把贴纸 dataURL 存在水印样式配置里(占 localStorage 配额),这里迁移到
 * IndexedDB 并改存 stickerId;迁移后 deep watch 会把不含 base64 的设置重新落盘。
 */
async function migrateLegacyWatermarkStickers(): Promise<void> {
  for (const preset of settings.watermarkPresets) {
    const legacy = (preset.config as { stickerDataUrl?: unknown }).stickerDataUrl;
    if (typeof legacy !== 'string' || !legacy) continue;
    const id = newId('wms');
    try {
      await addWatermarkSticker(id, legacy);
      preset.config.stickerId = id;
      delete (preset.config as { stickerDataUrl?: string }).stickerDataUrl;
    } catch (e) {
      console.error('[TagLab] 水印贴纸迁移失败', e);
    }
  }
}

void migrateLegacyWatermarkStickers();

/** 当前生效的接入点(恒非空:normalize 兜底回落第一条)。 */
export function activeEndpoint(): TlbNaiEndpoint {
  return settings.nai.endpoints.find(e => e.id === settings.nai.activeEndpointId) ?? settings.nai.endpoints[0];
}

/** 当前生效的提示词助手配置档(恒非空:normalize 兜底)。 */
export function activeBotProfile(): TlbBotProfile {
  return settings.bot.profiles.find(p => p.id === settings.bot.activeProfileId) ?? settings.bot.profiles[0];
}

/** 当前选中的画师串;未选/悬空 → null。 */
export function activeArtistPreset() {
  if (!settings.activeArtistId) return null;
  return settings.artistPresets.find(a => a.id === settings.activeArtistId) ?? null;
}

/** 质量词:选中预设读编辑草稿(载入自预设,💾 才写回);未选读全局输入;皆空 → 模型官方默认。 */
export function resolveQualityTags(): string {
  const raw = activeArtistPreset() ? artistEditor.quality : settings.nai.qualityTags;
  return raw.trim() || naiDefaultQualityTags(settings.nai.model);
}

/** 负面词:选中预设读编辑草稿;未选读全局输入;皆空 → 模型官方默认。 */
export function resolveUndesired(): string {
  const raw = activeArtistPreset() ? artistEditor.negative : settings.nai.undesiredContent;
  return raw.trim() || naiDefaultUndesired(settings.nai.model);
}

/** 当前生效画师串原文(编辑草稿;未选预设回落 artistDraft 临时内容)。 */
export function activeArtistPrompt(): string {
  return activeArtistPreset() ? artistEditor.prompt.trim() : artistDraft.text.trim();
}

/** 预设保存的出图参数键(无 seed)。 */
export const ARTIST_PARAM_KEYS = [
  'model',
  'sampler',
  'steps',
  'scale',
  'cfgRescale',
  'noiseSchedule',
  'varietyBoost',
  'portraitSize',
  'landscapeSize',
] as const;

/** 把当前编辑面的出图参数快照成预设可存结构。 */
export function snapshotArtistParams(): TlbArtistParams {
  const n = settings.nai;
  return {
    model: n.model,
    sampler: n.sampler,
    steps: n.steps,
    scale: n.scale,
    cfgRescale: n.cfgRescale,
    noiseSchedule: n.noiseSchedule,
    varietyBoost: n.varietyBoost,
    portraitSize: n.portraitSize,
    landscapeSize: n.landscapeSize,
  };
}

/** 手动从下拉选画师串(含「不使用」):选择即清掉临时画师串草稿。回填不走这里。 */
export function selectArtist(id: string): void {
  settings.activeArtistId = id;
  artistDraft.text = '';
}

/** 全局质量词(忽略画师串绑定):覆写 → 模型官方默认。多画师串对比用它。 */
export function globalQualityTags(): string {
  return settings.nai.qualityTags.trim() || naiDefaultQualityTags(settings.nai.model);
}

/** 画师串库的增删改(P0 直接操作 settings,保存自动落盘)。 */
export const artistStore = {
  add(preset?: Partial<TlbArtistPreset>): TlbArtistPreset {
    const item: TlbArtistPreset = {
      id: newId('art'),
      name: preset?.name ?? '新画师串',
      prompt: preset?.prompt ?? '',
      quality: preset?.quality ?? '',
      negative: preset?.negative ?? '',
      vibeIds: preset?.vibeIds ? [...preset.vibeIds] : [],
      params: preset?.params ? { ...preset.params } : undefined,
    };
    settings.artistPresets.push(item);
    return item;
  },
  duplicate(id: string): TlbArtistPreset | null {
    const src = settings.artistPresets.find(a => a.id === id);
    if (!src) return null;
    const copy: TlbArtistPreset = {
      ...src,
      id: newId('art'),
      name: `${src.name} 副本`,
      vibeIds: src.vibeIds ? [...src.vibeIds] : [],
      params: src.params ? { ...src.params } : undefined,
    };
    settings.artistPresets.push(copy);
    return copy;
  },
  remove(id: string): void {
    const idx = settings.artistPresets.findIndex(a => a.id === id);
    if (idx >= 0) settings.artistPresets.splice(idx, 1);
    if (settings.activeArtistId === id) settings.activeArtistId = '';
    void removeArtistPreview(id);
  },
};
