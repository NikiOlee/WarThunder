import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, setSetting, settings } from '../game/settings';
import {
  buildPlusAliasEmail,
  computeLevelFromXp,
  computeMatchReward,
  mapFirebaseErrorMessage,
  normalizeNickname,
  validateEmail,
  validateLoginIdentifier,
  validateNickname,
  validatePassword,
  validateRegistrationInput,
} from './accountValidation';

describe('Account validation, progression & error mapping', () => {
  it('validates nicknames with length and character rules', () => {
    assert.equal(validateNickname('TheTrueAdmin').ok, true);
    assert.equal(validateNickname('ЗлойМандарин228').ok, true);
    assert.equal(validateNickname('ItzPenguin').ok, true);
    assert.equal(validateNickname('ab').ok, false);
    assert.equal(validateNickname('x'.repeat(21)).ok, false);
    assert.equal(validateNickname('bad name!').ok, false);
    assert.equal(normalizeNickname('  TheTrueAdmin '), 'thetrueadmin');
  });

  it('validates registration form including password confirmation', () => {
    assert.equal(
      validateRegistrationInput({
        nickname: 'Player_01',
        email: 'player@example.com',
        password: 'password123',
        confirmPassword: 'password123',
      }).ok,
      true,
    );

    const mismatch = validateRegistrationInput({
      nickname: 'Player_01',
      email: 'player@example.com',
      password: 'password123',
      confirmPassword: 'password456',
    });
    assert.equal(mismatch.ok, false);
    assert.match(mismatch.error || '', /не совпадают/);

    assert.equal(validateEmail('bad-email').ok, false);
    assert.equal(validatePassword('12345').ok, false);
  });

  it('computes player level and match rewards accurately (including XP-only online modes)', () => {
    assert.equal(computeLevelFromXp(0), 1);
    assert.equal(computeLevelFromXp(249), 1);
    assert.equal(computeLevelFromXp(250), 2);
    assert.equal(computeLevelFromXp(750), 3);

    const tdmWin = computeMatchReward({ modeId: 'tdm100', won: true, playerKills: 12 });
    assert.equal(tdmWin.silverEarned, 12 * 50 + 150 + 500);
    assert.equal(tdmWin.xpEarned, 12 * 30 + 120);

    const train = computeMatchReward({ modeId: 'training', won: true, playerKills: 30 });
    assert.equal(train.silverEarned, 0);
    assert.equal(train.xpEarned, 0);

    const netPvpWin = computeMatchReward({ modeId: 'netpvp', won: true, playerKills: 6 });
    assert.equal(netPvpWin.silverEarned, 0);
    assert.equal(netPvpWin.xpEarned, 6 * 30 + 120);

    const netCoopLoss = computeMatchReward({ modeId: 'netcoop', won: false, playerKills: 5 });
    assert.equal(netCoopLoss.silverEarned, 0);
    assert.equal(netCoopLoss.xpEarned, 5 * 30 + 25);
  });

  it('maps Firebase error codes to localized messages across ru, sr, and en', () => {
    const prevLang = settings.language;
    const prevChosen = settings.languageChosen;
    try {
      setSetting('language', 'ru');
      assert.match(mapFirebaseErrorMessage({ code: 'auth/invalid-credential' }), /Неверная электронная почта или пароль/);
      assert.match(mapFirebaseErrorMessage({ code: 'auth/email-already-in-use' }), /уже зарегистрирована/);
      assert.match(mapFirebaseErrorMessage({ code: 'auth/operation-not-allowed' }), /Firebase Console/);
      assert.match(mapFirebaseErrorMessage({ code: 'permission-denied' }), /правил безопасности/);

      setSetting('language', 'sr');
      assert.match(mapFirebaseErrorMessage({ code: 'auth/invalid-credential' }), /Neispravna elektronska pošta ili lozinka/);
      assert.match(
        validateRegistrationInput({
          nickname: 'Player_01',
          email: 'player@example.com',
          password: 'password123',
          confirmPassword: 'password456',
        }).error || '',
        /Lozinke se ne podudaraju/,
      );

      setSetting('language', 'en');
      assert.match(mapFirebaseErrorMessage({ code: 'auth/invalid-credential' }), /Invalid email or password/);
      assert.match(
        validateRegistrationInput({
          nickname: 'Player_01',
          email: 'player@example.com',
          password: 'password123',
          confirmPassword: 'password456',
        }).error || '',
        /Passwords do not match/,
      );
    } finally {
      setSetting('language', prevLang ?? DEFAULTS.language);
      setSetting('languageChosen', prevChosen ?? DEFAULTS.languageChosen);
    }
  });

  it('validates login identifiers (email or nickname) and generates +alias test emails', () => {
    assert.deepEqual(validateLoginIdentifier('player@example.com'), { ok: true, kind: 'email' });
    assert.deepEqual(validateLoginIdentifier('Tank_Ace2'), { ok: true, kind: 'nickname' });
    assert.equal(validateLoginIdentifier('   ').ok, false);
    assert.equal(validateLoginIdentifier('bad@').ok, false);
    assert.equal(validateLoginIdentifier('ab').ok, false);

    assert.equal(buildPlusAliasEmail('nikita@gmail.com', 'Test_2'), 'nikita+test_2@gmail.com');
    assert.equal(buildPlusAliasEmail('nikita+old@gmail.com', 'TwinTwo'), 'nikita+twintwo@gmail.com');
    assert.equal(buildPlusAliasEmail('not-an-email', 'twin'), null);
  });
});
