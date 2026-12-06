import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ContactPage from '@/apps/marketing/app/contact/page';
import { getStaticProgram } from '@/data/programs/index';
import { COURSE_BUILDER_REQUESTS } from '@/lib/course-builder/offer';
import LicensesPage from '@/apps/marketing/app/store/licenses/page';
import { CLONE_LICENSES, STORE_PRODUCTS } from '@/lib/data/store-products';

type ContactParams = Record<string, string | string[] | undefined>;

afterEach(cleanup);

async function renderContact(params: ContactParams = {}) {
  render(await ContactPage({ searchParams: Promise.resolve(params) }));
  const subject = screen.getByRole('combobox', { name: 'How Can We Help?' });
  const message = screen.getByRole('textbox', { name: 'Your Message' });
  const form = message.closest('form')!;
  expect(form).toHaveAttribute('action', '/api/contact');
  expect(form).toHaveAttribute('method', 'post');
  return { subject, message, formData: new FormData(form) };
}

describe('contact destination defaults', () => {
  it('preserves the licensing topic and SKU from every public license card through the native inquiry form', async () => {
    render(<LicensesPage />);
    const links = screen.getAllByRole('link').map(link => new URL((link as HTMLAnchorElement).href));
    const review = links.filter(url => url.pathname === '/contact' && url.searchParams.get('topic') === 'platform-licensing');
    const selected = review.map(url => url.searchParams.get('product')).filter(Boolean);
    const offers = [...STORE_PRODUCTS.filter(item => item.id.startsWith('efh-')), ...CLONE_LICENSES];
    expect(selected.sort()).toEqual(offers.map(item => item.slug).sort());
    expect(review.some(url => !url.searchParams.has('product'))).toBe(true);
    expect(links.some(url => url.pathname.includes('/checkout') || url.pathname === '/store/cart')).toBe(false);
    cleanup();
    for (const url of review) {
      const { subject, message, formData } = await renderContact(Object.fromEntries(url.searchParams));
      expect(subject).toHaveValue('platform-licensing');
      expect(formData.get('interest')).toBe(url.searchParams.get('product') || 'platform-licensing');
      expect((message as HTMLTextAreaElement).value).toContain('license terms, deployment scope, delivery schedule and final pricing');
      cleanup();
    }
  });
  it('retains assisted Store product and delivery topic on the submitted form', async () => {
    const { subject, formData } = await renderContact({ topic: 'store-delivery', product: 'grant-guide' });
    expect(subject).toHaveValue('store-delivery');
    expect(formData.get('interest')).toBe('grant-guide');
  });
  it.each(['forklift', 'cna'])('uses the canonical program title and enrollment subject for %s inquiries', async (slug) => {
    const { subject, message, formData } = await renderContact({ program: slug });

    expect(subject).toHaveValue('enrollment');
    expect(message).toHaveValue(
      `I would like current availability, delivery details, access terms, and final pricing for ${getStaticProgram(slug)!.title}.`,
    );
    expect(formData.get('program')).toBe(getStaticProgram(slug)!.slug);
    expect(formData.get('interest')).toBeNull();
  });

  it('retains the program and employer training context in the actual submitted form', async () => {
    const { subject, message, formData } = await renderContact({ program: 'forklift', interest: 'employer-training' });

    expect(subject).toHaveValue('employer-partnership');
    expect(message).toHaveValue(
      'I am interested in employer training. I would like current availability, delivery details, access terms, and final pricing for Forklift and Manufacturing Operations.',
    );
    expect(formData.get('program')).toBe('forklift');
    expect(formData.get('interest')).toBe('employer-training');
    expect(formData.get('subject')).toBe('employer-partnership');
  });

  it('prefills the partnership topic from the employer meeting link', async () => {
    const { subject, formData } = await renderContact({ type: 'employer-partnership' });

    expect(subject).toHaveValue('employer-partnership');
    expect(formData.get('subject')).toBe('employer-partnership');
  });

  it.each([
    {},
    { program: 'unknown-program', interest: 'employer-training' },
    { program: ['forklift'], interest: 'employer-training' },
    { program: '<script>alert(1)</script>' },
  ])('leaves defaults empty for an absent or invalid program: %j', async (params) => {
    const { subject, message, formData } = await renderContact(params);

    expect(subject).toHaveValue('');
    expect(message).toHaveValue('');
    expect(formData.get('program')).toBeNull();
    expect(formData.get('interest')).toBeNull();
  });

  it.each([{ interest: 'unknown-interest' }, { interest: ['employer-training'] }])('ignores unrecognized or repeated employer interest: %j', async ({ interest }) => {
    const { subject, message, formData } = await renderContact({ program: 'forklift', interest });

    expect(subject).toHaveValue('enrollment');
    expect(message).toHaveValue(
      'I would like current availability, delivery details, access terms, and final pricing for Forklift and Manufacturing Operations.',
    );
    expect(formData.get('interest')).toBeNull();
  });

  it.each([
    { params: { course: 'advanced-welding' }, subject: 'enrollment', title: 'Advanced Welding' },
    { params: { product: 'training-bundle' }, subject: 'other', title: 'Training Bundle' },
    { params: { product: 'training-bundle', course: 'advanced-welding' }, subject: 'enrollment', title: 'Training Bundle' },
  ])('preserves existing product/course precedence for $params', async ({ params, subject: expectedSubject, title }) => {
    const { subject, message, formData } = await renderContact({
      ...params,
      program: 'forklift',
      interest: 'employer-training',
    });

    expect(subject).toHaveValue(expectedSubject);
    expect(message).toHaveValue(
      `I would like current availability, delivery details, access terms, and final pricing for ${title}.`,
    );
    expect(formData.get('program')).toBeNull();
    expect(formData.get('interest')).toBeNull();
  });

  it.each(Object.entries(COURSE_BUILDER_REQUESTS))('preserves the %s request and submission context', async (product, expectedMessage) => {
    const { subject, message, formData } = await renderContact({ product, program: 'forklift', interest: 'employer-training' });

    expect(subject).toHaveValue('course-builder');
    expect(message).toHaveValue(expectedMessage);
    expect(formData.get('interest')).toBe(product);
    expect(formData.get('program')).toBeNull();
  });
});
