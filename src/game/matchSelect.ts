import { getAllModes, getModeDef, type GameModeDef } from './modes';
import { BOMBARDMENT_MODE_ID, LONDON_MAP_ID } from './bombardment';

export type MatchOpponentType = 'bots' | 'players';
export type MatchOnlineFormat = 'pvp' | 'coop';

export interface MatchSelectState {
  opponentType: MatchOpponentType;
  format: MatchOnlineFormat | null;
  modeId: string | null;
  mapId: string | null;
}

const EXCLUDED_MATCH_MODES = new Set(['netpvp', 'netcoop', 'tutorial_range']);

export function getSelectableModes(): GameModeDef[] {
  return getAllModes().filter((m) => !EXCLUDED_MATCH_MODES.has(m.id));
}

export function getSelectableMapsForMode<T extends { id: string }>(
  modeId: string | null,
  allMaps: ReadonlyArray<T>,
): T[] {
  const playableMaps = allMaps.filter((m) => m.id !== 'firing_range');
  if (!modeId) return [];
  const modeDef = getModeDef(modeId);
  if (modeDef.mapOnly) {
    return playableMaps.filter((m) => m.id === modeDef.mapOnly);
  }
  return playableMaps.filter((m) => m.id !== LONDON_MAP_ID);
}

export function isModeValidForSelection(modeId: string | null): boolean {
  if (!modeId) return false;
  return getSelectableModes().some((m) => m.id === modeId);
}

export function isMapValidForMode<T extends { id: string }>(
  modeId: string | null,
  mapId: string | null,
  allMaps: ReadonlyArray<T>,
): boolean {
  if (!modeId || !mapId) return false;
  return getSelectableMapsForMode(modeId, allMaps).some((m) => m.id === mapId);
}

export function createInitialMatchSelectState<T extends { id: string }>(
  currentModeId: string,
  currentMapId: string,
  allMaps: ReadonlyArray<T>,
): MatchSelectState {
  const modes = getSelectableModes();
  const safeModeId = isModeValidForSelection(currentModeId)
    ? currentModeId
    : (modes[0]?.id ?? 'tdm100');

  const validMaps = getSelectableMapsForMode(safeModeId, allMaps);
  const safeMapId = validMaps.some((m) => m.id === currentMapId)
    ? currentMapId
    : (validMaps[0]?.id ?? null);

  return {
    opponentType: 'bots',
    format: null,
    modeId: safeModeId,
    mapId: safeMapId,
  };
}

export function selectOpponentType<T extends { id: string }>(
  prev: MatchSelectState,
  nextType: MatchOpponentType,
  allMaps: ReadonlyArray<T>,
): MatchSelectState {
  const nextFormat: MatchOnlineFormat | null =
    nextType === 'players' ? (prev.format ?? 'pvp') : null;
  const nextModeId = isModeValidForSelection(prev.modeId)
    ? prev.modeId
    : (getSelectableModes()[0]?.id ?? null);
  const nextMapId = isMapValidForMode(nextModeId, prev.mapId, allMaps) ? prev.mapId : null;
  return {
    opponentType: nextType,
    format: nextFormat,
    modeId: nextModeId,
    mapId: nextMapId,
  };
}

export function selectOnlineFormat<T extends { id: string }>(
  prev: MatchSelectState,
  nextFormat: MatchOnlineFormat,
  allMaps: ReadonlyArray<T>,
): MatchSelectState {
  const nextModeId = isModeValidForSelection(prev.modeId)
    ? prev.modeId
    : (getSelectableModes()[0]?.id ?? null);
  const nextMapId = isMapValidForMode(nextModeId, prev.mapId, allMaps) ? prev.mapId : null;
  return {
    ...prev,
    opponentType: 'players',
    format: nextFormat,
    modeId: nextModeId,
    mapId: nextMapId,
  };
}

export function selectMatchMode<T extends { id: string }>(
  prev: MatchSelectState,
  nextModeId: string,
  allMaps: ReadonlyArray<T>,
): MatchSelectState {
  if (!isModeValidForSelection(nextModeId)) {
    return prev;
  }
  const keepMap = isMapValidForMode(nextModeId, prev.mapId, allMaps);
  return {
    ...prev,
    modeId: nextModeId,
    mapId: keepMap ? prev.mapId : null,
  };
}

export function selectMatchMap<T extends { id: string }>(
  prev: MatchSelectState,
  nextMapId: string,
  allMaps: ReadonlyArray<T>,
): MatchSelectState {
  if (!isMapValidForMode(prev.modeId, nextMapId, allMaps)) {
    return prev;
  }
  return {
    ...prev,
    mapId: nextMapId,
  };
}

export function isMatchSelectionComplete<T extends { id: string }>(
  state: MatchSelectState,
  allMaps: ReadonlyArray<T>,
  isGuest: boolean,
): boolean {
  if (state.opponentType === 'players') {
    if (isGuest) return false;
    if (state.format !== 'pvp' && state.format !== 'coop') return false;
  }
  if (!isModeValidForSelection(state.modeId)) return false;
  return isMapValidForMode(state.modeId, state.mapId, allMaps);
}

export function isBombardmentModeSelected(modeId: string | null): boolean {
  return modeId === BOMBARDMENT_MODE_ID;
}
