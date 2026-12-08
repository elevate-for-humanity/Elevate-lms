// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudentEllieChat } from '@/components/student/StudentEllieChat';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('student request history', () => {
  it('loads recorded status and refreshes the saved decision', async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(Response.json({requests:[{id:'r1',label:'EPA 608 exam',status:'pending'}]}))
      .mockResolvedValueOnce(Response.json({requests:[{id:'r1',label:'EPA 608 exam',status:'executed'}]}));
    vi.stubGlobal('fetch', mock);
    render(<StudentEllieChat />);
    expect(await screen.findByText('EPA 608 exam — pending')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name:'Refresh'}));
    expect(await screen.findByText('EPA 608 exam — executed')).toBeTruthy();
  });
  it('restores an interrupted message without automatically submitting it twice', async () => {
    const mock = vi.fn().mockResolvedValueOnce(Response.json({requests:[]})).mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', mock);
    render(<StudentEllieChat />);
    expect(await screen.findByText('You have no recorded requests.')).toBeTruthy();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, {target:{value:'Request my exam'}});
    fireEvent.click(screen.getByRole('button', {name:/send/i}));
    expect(await screen.findByText(/connection was interrupted/)).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe('Request my exam');
    expect(mock).toHaveBeenCalledTimes(2);
  });
});
