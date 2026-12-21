import { describe, it, expect } from 'vitest';
import { pwaInstallMode, isIOSUserAgent } from './pwaInstall.js';

describe('pwaInstallMode', () => {
  it('is "installed" when running standalone, whatever else is true', () => {
    expect(pwaInstallMode({ standalone: true, installed: false, hasPrompt: true, ios: true })).toBe('installed');
  });
  it('is "installed" right after appinstalled fired, even in the tab', () => {
    expect(pwaInstallMode({ standalone: false, installed: true, hasPrompt: false, ios: false })).toBe('installed');
  });
  it('is "prompt" when the browser gave us an install prompt', () => {
    expect(pwaInstallMode({ standalone: false, installed: false, hasPrompt: true, ios: false })).toBe('prompt');
  });
  it('prefers a real prompt over the iOS steps', () => {
    expect(pwaInstallMode({ standalone: false, installed: false, hasPrompt: true, ios: true })).toBe('prompt');
  });
  it('is "ios" on an iPhone/iPad browser tab', () => {
    expect(pwaInstallMode({ standalone: false, installed: false, hasPrompt: false, ios: true })).toBe('ios');
  });
  it('is "none" when nothing can be offered (button hidden)', () => {
    expect(pwaInstallMode({ standalone: false, installed: false, hasPrompt: false, ios: false })).toBe('none');
  });
});

describe('isIOSUserAgent', () => {
  it('detects iPhone', () => {
    expect(isIOSUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'iPhone', 5)).toBe(true);
  });
  it('detects iPadOS posing as a Mac (MacIntel + touch)', () => {
    expect(isIOSUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true);
  });
  it('a real Mac (no touch) is not iOS', () => {
    expect(isIOSUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false);
  });
  it('Android is not iOS', () => {
    expect(isIOSUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 'Linux armv8l', 5)).toBe(false);
  });
  it('tolerates missing values', () => {
    expect(isIOSUserAgent(undefined, undefined, undefined)).toBe(false);
  });
});
