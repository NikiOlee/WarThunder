export type VoiceCueId =
  | 'pen'
  | 'nopen'
  | 'ricochet'
  | 'destroy'
  | 'skyEaster'
  | 'fuelExplosion'
  | 'trackDamaged'
  | 'miss'
  | 'weWereHit'
  | 'playerDeath'
  | 'barrelDamaged';

export type VoiceLanguage = 'ru' | 'en' | 'sr';

export const ALL_VOICE_LANGUAGES: ReadonlyArray<VoiceLanguage> = ['ru', 'en', 'sr'];

function buildLangVoiceMap(lang: VoiceLanguage): Record<VoiceCueId, string> {
  return {
    pen: `assets/voice/${lang}/pen.mp3`,
    nopen: `assets/voice/${lang}/nopen.mp3`,
    ricochet: `assets/voice/${lang}/ricochet.mp3`,
    destroy: `assets/voice/${lang}/destroy.mp3`,
    skyEaster: `assets/voice/${lang}/skyEaster.mp3`,
    fuelExplosion: `assets/voice/${lang}/fuelExplosion.mp3`,
    trackDamaged: `assets/voice/${lang}/trackDamaged.mp3`,
    miss: `assets/voice/${lang}/miss.mp3`,
    weWereHit: `assets/voice/${lang}/weWereHit.mp3`,
    playerDeath: `assets/voice/${lang}/playerDeath.mp3`,
    barrelDamaged: `assets/voice/${lang}/barrelDamaged.mp3`,
  };
}

export const VOICE_ASSET_FILES_BY_LANG: Record<VoiceLanguage, Record<VoiceCueId, string>> = {
  ru: buildLangVoiceMap('ru'),
  en: buildLangVoiceMap('en'),
  sr: buildLangVoiceMap('sr'),
};

export const VOICE_ASSET_FILES: Record<VoiceCueId, string> = VOICE_ASSET_FILES_BY_LANG.ru;

export const ALL_VOICE_CUES: ReadonlyArray<VoiceCueId> = [
  'pen',
  'nopen',
  'ricochet',
  'destroy',
  'skyEaster',
  'fuelExplosion',
  'trackDamaged',
  'miss',
  'weWereHit',
  'playerDeath',
  'barrelDamaged',
];

export function normalizeVoiceLanguage(lang?: string): VoiceLanguage {
  return lang === 'en' || lang === 'sr' ? lang : 'ru';
}

export function resolveAssetUrl(relativePath: string, baseUrl?: string): string {
  const envBase = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL;
  const rawBase = baseUrl !== undefined ? baseUrl : envBase || '/';
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const cleanRel = relativePath.replace(/^\/+/, '');
  return `${normalizedBase}${cleanRel}`;
}

export function resolveVoiceAssetUrl(
  cue: VoiceCueId,
  langOrBase: VoiceLanguage | string = 'ru',
  baseUrl?: string,
): string {
  const isLang = langOrBase === 'ru' || langOrBase === 'en' || langOrBase === 'sr';
  const lang: VoiceLanguage = isLang ? langOrBase : 'ru';
  const resolvedBase = isLang ? baseUrl : langOrBase;
  return resolveAssetUrl(VOICE_ASSET_FILES_BY_LANG[lang][cue], resolvedBase);
}

export interface VoiceHitContext {
  isPlayerOwner: boolean;
  isPlayerTarget: boolean;
  isMg: boolean;
  result: string;
  destroyed: boolean;
  isBenchmark?: boolean;
}

export interface VoiceMissContext {
  isPlayerOwner: boolean;
  isPlayerAlive: boolean;
  isMg?: boolean;
  hadTankImpact?: boolean;
  suppressMissVoice?: boolean;
  isBenchmark?: boolean;
}

/**
 * Selects which crew voiceover line (if any) should play for a tank hit event.
 * Handles both player attacks on enemies and incoming enemy hits on the player,
 * while ignoring benchmark mode, self-hits, bot-vs-bot chatter, and non-fatal MG plinks.
 */
export function resolveVoiceCueForHit(ctx: VoiceHitContext): VoiceCueId | null {
  if (ctx.isBenchmark) return null;
  if (ctx.isPlayerOwner && ctx.isPlayerTarget) return null;

  if (ctx.isPlayerTarget) {
    if (ctx.destroyed) return null;
    if (ctx.isMg) return null;
    switch (ctx.result) {
      case 'ricochet':
        return 'ricochet';
      case 'nopen':
        return 'nopen';
      case 'track':
        return 'trackDamaged';
      case 'barrel':
        return 'barrelDamaged';
      case 'fuel':
        return 'fuelExplosion';
      case 'pen':
      case 'crit':
        return 'weWereHit';
      default:
        return null;
    }
  }

  if (ctx.isPlayerOwner) {
    if (ctx.result === 'fuel') return 'fuelExplosion';
    if (ctx.destroyed) return 'destroy';
    if (ctx.isMg) return null;
    switch (ctx.result) {
      case 'ricochet':
        return 'ricochet';
      case 'nopen':
        return 'nopen';
      case 'track':
        return 'trackDamaged';
      case 'barrel':
        return 'barrelDamaged';
      case 'pen':
      case 'crit':
        return 'pen';
      default:
        return null;
    }
  }

  return null;
}

/**
 * Selects the miss voiceover when a player's cannon shell hits terrain/obstacles
 * or expires without striking any tank (excluding sky easter-egg shots and post-ricochet bounces).
 */
export function resolveVoiceCueForMiss(ctx: VoiceMissContext): VoiceCueId | null {
  if (
    ctx.isBenchmark ||
    !ctx.isPlayerOwner ||
    !ctx.isPlayerAlive ||
    ctx.isMg ||
    ctx.hadTankImpact ||
    ctx.suppressMissVoice
  ) {
    return null;
  }
  return 'miss';
}
