import { describe, expect, it } from 'vitest';
import {
  getAllowedOAuthOrigins,
  getPopupWindowFeatures,
  isPopupClosed,
  parseOAuthCallbackMessage,
} from '../utils/oauthPopup.ts';

describe('oauthPopup helpers', () => {
  describe('getAllowedOAuthOrigins', () => {
    it('returns the runtime window origin when API base URL is relative', () => {
      expect(getAllowedOAuthOrigins('https://app.example.com', '/api/v1')).toEqual([
        'https://app.example.com',
      ]);
    });

    it('includes the API origin when VITE_API_BASE_URL is an absolute cross-origin URL', () => {
      expect(
        getAllowedOAuthOrigins('https://app.example.com', 'https://api.example.com/api/v1'),
      ).toEqual(['https://app.example.com', 'https://api.example.com']);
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
    const allowed = ['https://app.example.com', 'https://api.example.com'];

    it('accepts OAUTH_AUTH_SUCCESS from the expected popup and allowed origin', () => {
      expect(
        parseOAuthCallbackMessage(
          { origin: 'https://app.example.com', source: popupRef, data: { type: 'OAUTH_AUTH_SUCCESS' } },
          popupRef,
          allowed,
        ),
      ).toEqual({ type: 'OAUTH_AUTH_SUCCESS' });

      expect(
        parseOAuthCallbackMessage(
          { origin: 'https://api.example.com', source: popupRef, data: { type: 'OAUTH_AUTH_SUCCESS' } },
          popupRef,
          allowed,
        ),
      ).toEqual({ type: 'OAUTH_AUTH_SUCCESS' });
    });

    it('accepts OAUTH_AUTH_ERROR with optional error text', () => {
      expect(
        parseOAuthCallbackMessage(
          {
            origin: 'https://app.example.com',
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
            origin: 'https://app.example.com',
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
          { origin: 'https://app.example.com', source: otherWindow, data: { type: 'OAUTH_AUTH_SUCCESS' } },
          popupRef,
          allowed,
        ),
      ).toBeNull();

      expect(
        parseOAuthCallbackMessage(
          { origin: 'https://app.example.com', source: popupRef, data: { type: 'OAUTH_AUTH_SUCCESS' } },
          null,
          allowed,
        ),
      ).toBeNull();

      expect(
        parseOAuthCallbackMessage(
          { origin: 'https://app.example.com', source: popupRef, data: { type: 'UNRELATED_EVENT' } },
          popupRef,
          allowed,
        ),
      ).toBeNull();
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
