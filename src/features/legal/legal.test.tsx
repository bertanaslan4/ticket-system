import { it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import LoginForm from '../auth/LoginForm';
import { setLanguage } from '../../i18n/index.js';
import { legalTexts, legalKinds } from './texts';
afterEach(cleanup);

function openSignup(onSignup: (body: any) => void) {
  setLanguage('tr');
  const view = render(<LoginForm onLogin={() => {}} onSignup={onSignup} busy={false} error={null} />);
  fireEvent.click(screen.getByRole('button', { name: /Yeni çalışma alanı|Ücretsiz|Kayıt|hesap oluştur/i }));
  return view;
}

it('signup shows two required consent boxes and one optional, unchecked marketing box', () => {
  const { container } = openSignup(() => {});
  const boxes = Array.from(container.querySelectorAll<HTMLInputElement>('.legal-consent input[type=checkbox]'));
  expect(boxes).toHaveLength(3);
  expect(boxes.map(b => b.required)).toEqual([true, true, false]);
  expect(boxes.every(b => !b.checked)).toBe(true);
  const hrefs = Array.from(container.querySelectorAll('.legal-consent a')).map(a => a.getAttribute('href'));
  expect(hrefs).toEqual(['/legal/terms', '/legal/privacy', '/legal/kvkk', '/legal/marketing']);
  expect(Array.from(container.querySelectorAll('.legal-consent a')).every(a => a.getAttribute('target') === '_blank')).toBe(true);
});

it('signup sends the consent flags with the form', () => {
  const onSignup = vi.fn();
  const { container } = openSignup(onSignup);
  const boxes = container.querySelectorAll<HTMLInputElement>('.legal-consent input[type=checkbox]');
  fireEvent.click(boxes[0]); fireEvent.click(boxes[1]);
  fireEvent.submit(boxes[0].closest('form')!);
  expect(onSignup).toHaveBeenCalledWith(expect.objectContaining({ accept_terms: true, acknowledge_kvkk: true, marketing_consent: false }));
});

it('every legal text names the company and has content', () => {
  for (const kind of legalKinds) {
    const text = legalTexts[kind];
    expect(text.title.length).toBeGreaterThan(5);
    expect(JSON.stringify(text)).toContain('BEKATOS');
    expect(text.sections.length).toBeGreaterThan(0);
  }
});

it('profile consent section lets the user withdraw marketing consent', async () => {
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const api = await import('../../lib/api');
  const spy = vi.spyOn(api, 'api').mockImplementation(async (path: string, body?: any) =>
    body ? { pending: [], marketing: body.marketing, history: [] } :
      { pending: [], marketing: true, history: [{ kind: 'terms', version: '2026-12-22', title: 'Üyelik ve Kullanım Sözleşmesi', url: '/legal/terms', accepted_at: '2026-12-22T10:00:00Z', withdrawn_at: null }] } as any);
  const { default: Section } = await import('./LegalConsentsSection');
  setLanguage('tr');
  render(<QueryClientProvider client={new QueryClient()}><Section /></QueryClientProvider>);
  const box = await screen.findByRole('checkbox') as HTMLInputElement;
  expect(box.checked).toBe(true);
  expect(screen.getByText('Üyelik ve Kullanım Sözleşmesi')).toBeTruthy();
  fireEvent.click(box);
  await screen.findByText(/izin verilmedi/);
  expect(spy).toHaveBeenCalledWith('/me/consents', { marketing: false });
  spy.mockRestore();
});
