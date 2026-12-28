import { describe, expect, it } from 'vitest';
import {
  extractOAuthCallbackOrigin,
  getAllowedOAuthOrigins,
  getPopupWindowFeatures,
  isPopupClosed,
  parseOAuthCallbackMessage,
} from '../utils/oauthPopup.ts';

describe('oauthPopup helpers', () => {
  describe('getAllowedOAuthOrigins', () => {
    it('returns the runtime window origin when API base URL is relative', () => {
      expect(getAllowedOAuthOrigins('https://ghostrequest.vercel.app', '/api/v1')).toEqual([
        'https://ghostrequest.vercel.app',
      ]);
    });

    it('includes the API origin when VITE_API_BASE_URL is an absolute cross-origin URL', () => {
      expect(
        getAllowedOAuthOrigins(
          'https://ghostrequest.vercel.app',
          'https://ghostrequest-backend.vercel.app/api/v1',
        ),
      ).toEqual(['https://ghostrequest.vercel.app', 'https://ghostrequest-backend.vercel.app']);
    });

    it('includes the exact callbackOrigin when frontend uses relative proxy and backend callback runs on another port', () => {
      const authUrl =
        'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=http%3A%2F%2Flocalhost%3A4000%2Fauth%2Fcallback';
      const callbackOrigin = extractOAuthCallbackOrigin(authUrl);
      expect(callbackOrigin).toBe('http://localhost:4000');
      expect(
        getAllowedOAuthOrigins('http://localhost:3000', '/api/v1', callbackOrigin),
      ).toEqual(['http://localhost:3000', 'http://localhost:4000']);
      expect(extractOAuthCallbackOrigin('not-a-url')).toBeUndefined();
      expect(
        extractOAuthCallbackOrigin('https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=javascript%3Aalert(1)'),
      ).toBeUndefined();
    });

    it('deduplicates matching origins and ignores null or malformed values', () => {
      expect(
        getAllowedOAuthOrigins('http://localhost:3000', 'http://localhost:3000/api/v1'),
      ).toEqual(['http://localhost:3000']);
      expect(getAllowedOAuthOrigins('null', 'not-a-url')).toEqual([]);
    });
  });

  describe('parseOAuthCallbackMessage', () => {
    const popupRef = { closed: false } as unknown as Window;
    const allowed = [
      'https://ghostrequest.vercel.app',
      'https://ghostrequest-backend.vercel.app',
    ];

    it('accepts OAUTH_AUTH_SUCCESS from the expected popup and allowed origin', () => {
      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest.vercel.app',
            source: popupRef,
            data: { type: 'OAUTH_AUTH_SUCCESS' },
          },
          popupRef,
          allowed,
        ),
      ).toEqual({ type: 'OAUTH_AUTH_SUCCESS' });

      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest-backend.vercel.app',
            source: popupRef,
            data: { type: 'OAUTH_AUTH_SUCCESS' },
          },
          popupRef,
          allowed,
        ),
      ).toEqual({ type: 'OAUTH_AUTH_SUCCESS' });
    });

    it('accepts OAUTH_AUTH_ERROR with optional error text', () => {
      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest.vercel.app',
            source: popupRef,
            data: { type: 'OAUTH_AUTH_ERROR', error: 'Sign-in was cancelled.' },
          },
          popupRef,
          allowed,
        ),
      ).toEqual({ type: 'OAUTH_AUTH_ERROR', error: 'Sign-in was cancelled.' });

      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest.vercel.app',
            source: popupRef,
            data: { type: 'OAUTH_AUTH_ERROR', error: '   ' },
          },
          popupRef,
          allowed,
        ),
      ).toEqual({ type: 'OAUTH_AUTH_ERROR', error: undefined });
    });

    it('rejects messages with wrong origin, wrong source, missing popup, or unknown payload', () => {
      const otherWindow = { closed: false } as unknown as Window;

      expect(
        parseOAuthCallbackMessage(
          { origin: 'https://evil.example', source: popupRef, data: { type: 'OAUTH_AUTH_SUCCESS' } },
          popupRef,
          allowed,
        ),
      ).toBeNull();

      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest.vercel.app',
            source: otherWindow,
            data: { type: 'OAUTH_AUTH_SUCCESS' },
          },
          popupRef,
          allowed,
        ),
      ).toBeNull();

      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest.vercel.app',
            source: popupRef,
            data: { type: 'OAUTH_AUTH_SUCCESS' },
          },
          null,
          allowed,
        ),
      ).toBeNull();

      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest.vercel.app',
            source: popupRef,
            data: { type: 'UNRELATED_EVENT' },
          },
          popupRef,
          allowed,
        ),
      ).toBeNull();
    });

    it('accepts OAUTH_REAUTH_SUCCESS and OAUTH_REAUTH_ERROR and rejects incomplete reauth payloads', () => {
      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest-backend.vercel.app',
            source: popupRef,
            data: {
              type: 'OAUTH_REAUTH_SUCCESS',
              provider: 'google',
              reauthToken: 'reauth_tok_abc',
              intent: 'reauth_delete',
            },
          },
          popupRef,
          allowed,
        ),
      ).toEqual({
        type: 'OAUTH_REAUTH_SUCCESS',
        provider: 'google',
        reauthToken: 'reauth_tok_abc',
        intent: 'reauth_delete',
      });

      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest-backend.vercel.app',
            source: popupRef,
            data: {
              type: 'OAUTH_REAUTH_ERROR',
              provider: 'github',
              error: 'Account mismatch',
              code: 'OAUTH_REAUTH_MISMATCH',
            },
          },
          popupRef,
          allowed,
        ),
      ).toEqual({
        type: 'OAUTH_REAUTH_ERROR',
        provider: 'github',
        error: 'Account mismatch',
        code: 'OAUTH_REAUTH_MISMATCH',
      });

      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest-backend.vercel.app',
            source: popupRef,
            data: {
              type: 'OAUTH_REAUTH_SUCCESS',
              provider: 'google',
              reauthToken: '',
            },
          },
          popupRef,
          allowed,
        ),
      ).toBeNull();

      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://ghostrequest-backend.vercel.app',
            source: popupRef,
            data: {
              type: 'OAUTH_AUTH_ERROR',
              error: 'Scheduled for deletion',
              code: 'ACCOUNT_PENDING_DELETION',
              scheduledDeletionAt: '2026-07-01T00:00:00.000Z',
            },
          },
          popupRef,
          allowed,
        ),
      ).toEqual({
        type: 'OAUTH_AUTH_ERROR',
        error: 'Scheduled for deletion',
        code: 'ACCOUNT_PENDING_DELETION',
        scheduledDeletionAt: '2026-07-01T00:00:00.000Z',
      });
    });
  });

  describe('popup window helpers', () => {
    it('centers popup features safely within the parent window', () => {
      const features = getPopupWindowFeatures({
        screenX: 100,
        screenY: 50,
        outerWidth: 1200,
        outerHeight: 800,
      });
      expect(features).toContain('width=560,height=680');
      expect(features).toContain('left=420,top=110');
    });

    it('handles closed, null, and throwing cross-origin popup checks safely', () => {
      expect(isPopupClosed(null)).toBe(true);
      expect(isPopupClosed({ closed: true })).toBe(true);
      expect(isPopupClosed({ closed: false })).toBe(false);
      expect(
        isPopupClosed({
          get closed(): boolean {
            throw new Error('Blocked');
          },
        }),
      ).toBe(false);
    });
  });
});
