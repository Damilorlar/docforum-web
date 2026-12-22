import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { LOCALE_LABELS, SUPPORTED_LOCALES } from '../i18n/locales';
import { useLocaleStore } from '../store/locale-store';
import { render, screen } from '../test/render';
import { LanguageSwitcher } from './LanguageSwitcher';

afterEach(() => {
  act(() => {
    useLocaleStore.getState().setLocale('en');
  });
});

describe('LanguageSwitcher language names (#454)', () => {
  it('marks every option with the lang of its locale', () => {
    render(<LanguageSwitcher />);

    for (const value of SUPPORTED_LOCALES) {
      const option = screen.getByRole('option', { name: LOCALE_LABELS[value].native });
      expect(option).toHaveAttribute('lang', value);
      expect(option).toHaveAttribute('value', value);
    }
  });

  it('keeps the lang attribute in step when the locale changes', () => {
    render(<LanguageSwitcher />);

    act(() => {
      useLocaleStore.getState().setLocale('es');
    });

    for (const value of SUPPORTED_LOCALES) {
      const option = screen.getByRole('option', { name: LOCALE_LABELS[value].native });
      expect(option).toHaveAttribute('lang', value);
    }
  });
});
