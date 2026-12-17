import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialMatchSelectState,
  getSelectableMapsForMode,
  getSelectableModes,
  isMatchSelectionComplete,
  selectMatchMap,
  selectMatchMode,
  selectOnlineFormat,
  selectOpponentType,
} from './matchSelect';

const MAPS = [
  { id: 'hills' },
  { id: 'city' },
  { id: 'london' },
  { id: 'firing_range' },
];

test('Selectable modes match bot modes for both bots and players flows', () => {
  const modeIds = getSelectableModes().map((m) => m.id);
  assert.deepEqual(modeIds, ['tdm100', 'rounds5v5', 'training', 'juggernaut', 'dead', 'bombardment']);
});

test('Selectable maps filter strictly by mode (bombardment -> london only, others -> hills and city)', () => {
  assert.deepEqual(
    getSelectableMapsForMode('tdm100', MAPS).map((m) => m.id),
    ['hills', 'city'],
  );
  assert.deepEqual(
    getSelectableMapsForMode('juggernaut', MAPS).map((m) => m.id),
    ['hills', 'city'],
  );
  assert.deepEqual(
    getSelectableMapsForMode('bombardment', MAPS).map((m) => m.id),
    ['london'],
  );
});

test('Changing mode resets invalid lower map selection while preserving valid map selection', () => {
  let state = createInitialMatchSelectState('tdm100', 'hills', MAPS);
  assert.equal(state.opponentType, 'bots');
  assert.equal(state.modeId, 'tdm100');
  assert.equal(state.mapId, 'hills');
  assert.equal(isMatchSelectionComplete(state, MAPS, false), true);

  // Switching to rounds5v5 preserves hills
  state = selectMatchMode(state, 'rounds5v5', MAPS);
  assert.equal(state.modeId, 'rounds5v5');
  assert.equal(state.mapId, 'hills');
  assert.equal(isMatchSelectionComplete(state, MAPS, false), true);

  // Switching to bombardment invalidates hills -> mapId resets to null, launch disabled
  state = selectMatchMode(state, 'bombardment', MAPS);
  assert.equal(state.modeId, 'bombardment');
  assert.equal(state.mapId, null);
  assert.equal(isMatchSelectionComplete(state, MAPS, false), false);

  // Selecting london completes selection
  state = selectMatchMap(state, 'london', MAPS);
  assert.equal(state.mapId, 'london');
  assert.equal(isMatchSelectionComplete(state, MAPS, false), true);

  // Switching back to tdm100 invalidates london -> mapId resets to null
  state = selectMatchMode(state, 'tdm100', MAPS);
  assert.equal(state.modeId, 'tdm100');
  assert.equal(state.mapId, null);
  assert.equal(isMatchSelectionComplete(state, MAPS, false), false);
});

test('Players flow requires format (pvp/coop) and authenticated account', () => {
  let state = createInitialMatchSelectState('tdm100', 'hills', MAPS);
  state = selectOpponentType(state, 'players', MAPS);
  assert.equal(state.opponentType, 'players');
  assert.equal(state.format, 'pvp');
  assert.equal(isMatchSelectionComplete(state, MAPS, false), true);
  assert.equal(isMatchSelectionComplete(state, MAPS, true), false);

  state = selectOnlineFormat(state, 'coop', MAPS);
  assert.equal(state.format, 'coop');
  assert.equal(state.mapId, 'hills');
  assert.equal(isMatchSelectionComplete(state, MAPS, false), true);
});
