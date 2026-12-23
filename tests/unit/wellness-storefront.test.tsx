import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WellnessStorefront } from '@/components/tenant/WellnessStorefront';
import type { PublishedTenantSite } from '@/lib/tenant/site-types';

const site = {
  id: 'wellness-test', subdomain: 'meri-gold-round', siteName: 'Meri-Gold-Round', organizationId: null,
  config: { products: [{ name: 'Botanical oil', href: '/products/oil', price: '45.00', image: '/oil.webp' }], contact: { email: 'shop@example.com' }, footer: {} },
} as PublishedTenantSite;
const show = () => render(<WellnessStorefront site={site} pathname="/shop" basePath="/sites/meri-gold-round"><p>Contact content</p></WellnessStorefront>);
const addButtonFor = (name: string) => {
  const card = screen.getByRole('heading', { name }).closest('article');
  const button = card?.querySelector('button');
  if (!button) throw new Error(`No bag button found for ${name}`);
  return button as HTMLButtonElement;
};
beforeEach(() => {
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Curvature shopping flow', () => {
  it('renders the saved builder homepage media, copy and layout rather than the fixed storefront defaults', () => {
    const edited = structuredClone(site);
    edited.config.meta = { heroImageOverride: '/outdated-photo.jpg' };
    edited.config.pages = [{ id: 'home', slug: '/', title: 'Home', sections: [{
      id: 'hero', type: 'hero', settings: { layout: 'editorial' },
      content: { title: 'Our updated ritual', image: '/owner-new-photo.jpg', imageAlt: 'New owner photo', buttonText: 'Browse oils', buttonHref: '/shop' },
    }] }, { id: 'shop', slug: '/shop', title: 'Shop', sections: [] }];
    const { container } = render(<WellnessStorefront site={edited} pathname="/" basePath="/sites/meri-gold-round">{null}</WellnessStorefront>);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Our updated ritual');
    expect(screen.getByRole('img', { name: 'New owner photo' })).toHaveAttribute('src', '/owner-new-photo.jpg');
    expect(screen.getByRole('link', { name: 'Browse oils' })).toHaveAttribute('href', '/sites/meri-gold-round/shop');
    expect(container.querySelector('[data-page="/"]')).toHaveAttribute('data-layout', 'editorial');
  });
  it('adds products, restores the bag across navigation and updates quantities and subtotal', async () => {
    const { unmount } = show();
    fireEvent.click(addButtonFor('Botanical oil'));
    expect(screen.getByRole('button', { name: 'Shopping bag, 1 items' })).toBeTruthy();
    unmount(); show();
    fireEvent.click(screen.getByRole('button', { name: 'Shopping bag, 1 items' }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase Botanical oil' }));
    expect(screen.getByText('$90.00')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText('Your next ritual is waiting.')).toBeTruthy();
  });
  it('shows the canonical tea box & bag sets at the owner price with their UPCs', () => {
    show();
    for (const tea of ['Sip & Shrink', 'Mint Glow', 'Citrus Detox', 'Vitality Cleanse']) {
      expect(screen.getByRole('heading', { name: `${tea} Tea — Box & Bag Set` })).toBeTruthy();
    }
    expect(screen.getAllByText('$24.99')).toHaveLength(4);
    expect(screen.getByText('UPC 884400019486')).toBeTruthy();
    expect(screen.getByText('UPC 884400378729')).toBeTruthy();
    expect(screen.getByText('UPC 884400384010')).toBeTruthy();
    expect(screen.getByText('UPC 884400797179')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Glucomannan Companion' })).toBeTruthy();
  });
  it('renders a product with a zero stock count as sold out and blocks adding it', () => {
    const soldOut = structuredClone(site);
    soldOut.config.products = [{ name: 'Sold out oil', href: '/products/sold-out-oil', price: '10.00', image: '/oil.webp', stockCount: 0 }];
    render(<WellnessStorefront site={soldOut} pathname="/shop" basePath="/sites/meri-gold-round">{null}</WellnessStorefront>);
    expect(screen.getAllByText('Sold out').length).toBeGreaterThan(0);
    expect(addButtonFor('Sold out oil').disabled).toBe(true);
  });
  it('does not accept malformed saved quantities or unknown products', () => {
    localStorage.setItem('wellness-cart:wellness-test', JSON.stringify({ '/products/oil': -1, '/products/unknown': 4 }));
    show();
    expect(screen.getByRole('button', { name: 'Shopping bag, 0 items' })).toBeTruthy();
  });
  it('keeps the cart on request failure and only acknowledges a saved invoice request', async () => {
    const request = vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Try again' }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });
    vi.stubGlobal('fetch', request);
    show();
    fireEvent.click(addButtonFor('Botanical oil'));
    fireEvent.click(screen.getByRole('button', { name: 'Shopping bag, 1 items' }));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Shopper' } });
    fireEvent.change(screen.getByLabelText('Email for your invoice'), { target: { value: 'shopper@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Request invoice' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Try again'));
    expect(screen.getByRole('button', { name: 'Shopping bag, 1 items' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Request invoice' }));
    await waitFor(() => expect(screen.getByText(/Your invoice request was saved/)).toBeTruthy());
    const payload = JSON.parse(request.mock.calls[1][1].body);
    expect(payload.message).toContain('1 × Botanical oil');
    expect(payload.message).toContain('not a payment');
  });
});

it('keeps the image nodes from first render attached across bag hydration and later state changes', () => {
  localStorage.setItem('wellness-cart:wellness-test', JSON.stringify({ '/products/p5': 1 }));
  const many = structuredClone(site);
  many.config.products = Array.from({ length: 12 }, (_, i) => ({
    name: `Product ${i}`, href: `/products/p${i}`, price: '10.00',
    image: `/img/p${i}.webp`, description: `Description ${i}`,
  }));
  const { container } = render(<WellnessStorefront site={many} pathname="/" basePath="/sites/meri-gold-round">{null}</WellnessStorefront>);
  const images = [...container.querySelectorAll('main img')];
  // Hero, four featured product cards, story photo and the slideshow frame.
  expect(images).toHaveLength(7);
  const expectStable = () => {
    const current = [...container.querySelectorAll('main img')];
    expect(current).toHaveLength(images.length);
    current.forEach((img, index) => expect(img).toBe(images[index]));
  };
  // Advancing the slideshow re-renders the storefront; the product cards
  // must reconcile in place rather than remount. A remount replaces their
  // <img> nodes, which is what detached the nodes the public navigation
  // audit had just enumerated on /sites/meri-gold-round.
  fireEvent.click(screen.getByRole('button', { name: 'Next ritual' }));
  expectStable();
  // Adding to the bag re-renders through the bag state as well.
  fireEvent.click(screen.getAllByRole('button', { name: /add to bag/i })[0]);
  expect(screen.getByRole('button', { name: /Shopping bag, \d+ items/ })).toBeTruthy();
  expectStable();
});

it('filters the shopping collection and restores it after an empty search',()=>{
 show();
 fireEvent.change(screen.getByRole('searchbox',{name:'Search products'}),{target:{value:'not in this catalog'}});
 expect(screen.getByText('No matching products')).toBeTruthy();
 expect(screen.queryByRole('button',{name:/add to bag/i})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Show all products'}));
 expect(screen.getAllByRole('button',{name:/add to bag/i}).length).toBeGreaterThan(0);
});

it('plays the film inline, falls back to muted playback, and enables sound on request', async () => {
  let onVisibility: (entries: Array<{ intersectionRatio: number }>) => void = () => {};
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof onVisibility) { onVisibility = callback; }
    observe() {} disconnect() {}
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
    .mockRejectedValueOnce(new DOMException('User interaction required', 'NotAllowedError'))
    .mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  try {
    render(<WellnessStorefront site={site} pathname="/" basePath="/sites/meri-gold-round">{null}</WellnessStorefront>);
    const video = screen.getByLabelText('The Meri-Gold-Round brand film') as HTMLVideoElement;
    expect(video.controls).toBe(false);
    expect(video.querySelector('track')?.hasAttribute('default')).toBe(false);
    expect(screen.getByRole('button', { name: 'Closed captions' }).getAttribute('aria-pressed')).toBe('false');
    expect(video.closest('#brand-film')?.previousElementSibling?.textContent).toContain('A whole lot of you.');
    expect(document.querySelector('audio')).toBeNull();
    onVisibility([{ intersectionRatio: 1 }]);
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(video.muted).toBe(true);
    fireEvent.volumeChange(video);
    fireEvent.click(screen.getByRole('button', { name: 'Hear narration and music' }));
    expect(video.muted).toBe(false);
    onVisibility([{ intersectionRatio: 0 }]);
    expect(pause).toHaveBeenCalled();
  } finally {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
