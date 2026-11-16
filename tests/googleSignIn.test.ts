import { describe, expect, it } from 'vitest';
import { SIGN_IN_SCOPES } from '../src/googleSignIn';

describe('Continue with Google in one window', () => {
  it('asks for sign-in and read-only Gmail together, nothing more', () => {
    expect(SIGN_IN_SCOPES.split(' ').sort()).toEqual(
      ['email', 'https://www.googleapis.com/auth/gmail.readonly', 'openid', 'profile'].sort(),
    );
    expect(SIGN_IN_SCOPES).not.toMatch(/gmail\.(modify|send|compose)|mail\.google\.com/);
  });
});
