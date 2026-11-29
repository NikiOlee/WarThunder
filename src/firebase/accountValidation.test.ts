import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapFirebaseErrorMessage,
  normalizeNickname,
  validateEmail,
  validateNickname,
  validatePassword,
  validateRegistrationInput,
  validateVerificationCode,
} from './accountValidation';

describe('Account validation & error mapping', () => {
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
    assert.equal(validateVerificationCode('123456').ok, true);
    assert.equal(validateVerificationCode('12345').ok, false);
    assert.equal(validateVerificationCode('12a456').ok, false);
  });

  it('maps Firebase error codes to clear localized Russian messages', () => {
    assert.match(mapFirebaseErrorMessage({ code: 'auth/invalid-credential' }), /Неверная электронная почта или пароль/);
    assert.match(mapFirebaseErrorMessage({ code: 'auth/email-already-in-use' }), /уже зарегистрирована/);
    assert.match(mapFirebaseErrorMessage({ code: 'auth/operation-not-allowed' }), /Firebase Console/);
  });
});
