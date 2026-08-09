import { describe, expect, it } from 'vitest';
import { isThemePreference, nextThemePreference, resolveTheme } from '../theme';

describe('theme preference', () => {
  it.each(['system', 'light', 'dark'] as const)('accepts %s', value => {
    expect(isThemePreference(value)).toBe(true);
  });

  it.each([null, '', 'auto', 'sepia'])('rejects %s', value => {
    expect(isThemePreference(value)).toBe(false);
  });

  it('cycles system to light to dark to system', () => {
    expect(nextThemePreference('system')).toBe('light');
    expect(nextThemePreference('light')).toBe('dark');
    expect(nextThemePreference('dark')).toBe('system');
  });

  it('resolves system and explicit choices', () => {
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});
