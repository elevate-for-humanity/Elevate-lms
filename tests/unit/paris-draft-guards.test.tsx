import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ParisDocuments } from '@/components/paris/ParisDocuments';
import { ParisFloatingButton } from '@/components/paris/ParisFloatingButton';

const scope = { surface: 'portal' as const, conversationId: 'fixture-conversation', page: '/account/ai-team', subjectId: 'fixture-user' };
const button = (name: string) => screen.getByRole('button', { name });
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const unload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
const request = () => { const fetcher = vi.fn<typeof fetch>(); vi.stubGlobal('fetch', fetcher); return fetcher; };

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function newDraft() {
  fireEvent.click(button('Documents'));
  await screen.findByText('No saved documents in this conversation.');
  fireEvent.click(button('New document'));
  change('Document title', 'Private draft');
  change('Document text', 'Unsaved draft body');
}

it('protects close, Escape and backdrop until discard is explicitly approved', async () => {
  request().mockResolvedValueOnce(Response.json({ documents: [], nextOffset: null }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  function Chat(props: { onDocumentDirtyChange?: (dirty: boolean) => void; surface?: string }) {
    return <ParisDocuments {...scope} onDirtyChange={props.onDocumentDirtyChange} />;
  }
  render(<ParisFloatingButton surface="portal" Chat={Chat} />);
  fireEvent.click(button('Open PARIS Portal Assistant'));
  await newDraft();
  fireEvent.click(button('Close PARIS'));
  fireEvent.keyDown(window, { key: 'Escape' });
  const dialog = screen.getByRole('dialog', { name: 'PARIS Portal Assistant' });
  fireEvent.click(dialog.querySelector('[aria-hidden=true]')!);
  expect(confirm).toHaveBeenCalledTimes(3);
  expect(screen.getByLabelText('Document text')).toHaveValue('Unsaved draft body');
  confirm.mockReturnValue(true);
  fireEvent.click(button('Close PARIS'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(unload()).toBe(true);
  fireEvent.click(button('Open PARIS Portal Assistant'));
  fireEvent.click(button('Close PARIS'));
  expect(confirm).toHaveBeenCalledTimes(4);
});

it('guards direct unload and internal links only until edits have been saved or discarded', async () => {
  const fetcher = request();
  fetcher.mockResolvedValueOnce(Response.json({ documents: [], nextOffset: null }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const stopLink = vi.fn((event: React.MouseEvent) => event.preventDefault());
  const dirty = vi.fn();
  render(<><a onClick={stopLink} href="/course">Open course</a>
    <a onClick={stopLink} href="/course" target="_blank">Open new tab</a>
    <a onClick={stopLink} href="#section">Jump</a>
    <ParisDocuments {...scope} onDirtyChange={dirty} /></>);
  expect(unload()).toBe(true);
  await newDraft();
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(unload()).toBe(false);
  fireEvent.click(screen.getByText('Open course'));
  expect(stopLink).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Open new tab'));
  fireEvent.click(screen.getByText('Jump'));
  fireEvent.click(screen.getByText('Open course'), { ctrlKey: true });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(stopLink).toHaveBeenCalledTimes(3);
  fireEvent.click(button('Documents'));
  expect(unload()).toBe(false); // Collapsing the editor keeps the draft mounted.
  fireEvent.click(button('Documents'));
  fireEvent.click(button('Discard draft changes'));
  expect(unload()).toBe(true);
  expect(dirty).toHaveBeenLastCalledWith(false);
  change('Document title', 'Saved plan');
  change('Document text', 'Saved document body');
  fetcher.mockResolvedValueOnce(Response.json({ document: {id:'id1',title:'Saved plan',content:'Saved document body',version:1,updatedAt:'2026-12-07'} }));
  fireEvent.click(button('Save document'));
  await screen.findByText('Saved version 1.');
  // Same passive-effect boundary as the restore conflict: the saved notice
  // renders before the effect cleanup disarms the beforeunload listener.
  await waitFor(() => expect(unload()).toBe(true));
  fireEvent.click(screen.getByText('Open course'));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(dirty).toHaveBeenLastCalledWith(false);
});

it('preserves the selected historical title and text through restore conflict, copy and save', async () => {
  const fetcher = request();
  const id = '068c14e1-e51e-4f27-ab51-e40314af3614';
  const latest = { id, title:'Renamed plan', content:'Current contents', version:2, updatedAt:'2026-12-07' };
  const past = { ...latest, title:'Original plan', content:'Historical contents', version:1 };
  fetcher.mockResolvedValueOnce(Response.json({documents:[latest],nextOffset:null}));
  const dirtyGuardChecks: boolean[] = [];
  render(<ParisDocuments {...scope} onDirtyChange={(dirty) => {
    if (dirty) dirtyGuardChecks.push(unload());
  }} />);
  fireEvent.click(button('Documents'));
  await screen.findByRole('option',{name:latest.title});
  fetcher.mockResolvedValueOnce(Response.json({document:latest,versions:[latest,past],nextHistoryOffset:null}));
  change('Saved documents', id);
  await screen.findByDisplayValue(latest.content);
  fetcher.mockResolvedValueOnce(Response.json({document:past,versions:[latest,past],nextHistoryOffset:null}));
  change('Version history','1');
  await screen.findByRole('heading',{name:'Version 1 · Original plan'});
  fetcher.mockResolvedValueOnce(Response.json({error:'Revision changed'}, {status:409}));
  fireEvent.click(button('Restore as new version'));
  await screen.findByText(/A newer version exists/);
  // The conflict notice renders in the same commit that makes the restored
  // text a dirty draft, but the beforeunload listener is armed by the passive
  // effect that follows the commit. Wait for the guard itself, not the text.
  await waitFor(() => expect(unload()).toBe(false));
  expect(dirtyGuardChecks).toEqual([false]);
  expect(unload()).toBe(false);
  expect(screen.getByLabelText('Document title')).toHaveValue(past.title);
  expect(screen.getByLabelText('Document text')).toHaveValue(past.content);
  fireEvent.click(button('Keep as new draft'));
  fetcher.mockImplementationOnce(async (_url, opts) => {
    const b = JSON.parse(String(opts?.body));
    expect(b).toMatchObject({expectedVersion:0,title:past.title,content:past.content});
    expect(b.documentId).not.toBe(id);
    return Response.json({document:{...past,id:b.documentId}});
  });
  fireEvent.click(button('Save document'));
  await screen.findByText('Saved version 1.');
  await waitFor(() => expect(unload()).toBe(true));
});

it('cancels a programmatic same-document navigation and honors an already approved link once', async () => {
  request().mockResolvedValueOnce(Response.json({ documents: [], nextOffset: null }));
  const navigation = new EventTarget();
  vi.stubGlobal('navigation', navigation);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const navigate = (href: string, sameDocument: boolean) => navigation.dispatchEvent(
    Object.assign(new Event('navigate', { cancelable: true }), { destination: { url: new URL(href, location.href).href, sameDocument } }),
  );
  render(<><a href="/course" onClick={(event) => event.preventDefault()}>Course</a><ParisDocuments {...scope} /></>);
  await newDraft();
  expect(navigate('/course', true)).toBe(false);
  expect(navigate('#lesson', true)).toBe(true);
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByText('Course'));
  expect(navigate('/course', true)).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(2);
  confirm.mockReturnValue(false);
  expect(navigate('/course', true)).toBe(false);
  expect(unload()).toBe(false);
});
