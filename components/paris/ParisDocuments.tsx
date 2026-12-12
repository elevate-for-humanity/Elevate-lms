'use client';

import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

interface Version { version: number; updatedAt: string }
interface DocumentSummary extends Version { id: string; title: string }
interface ChatDocument extends DocumentSummary { content: string }
interface DocumentScope {
  conversationId: string;
  surface: 'learner' | 'portal';
  page: string;
  subjectId?: string | null;
}
export interface DocumentNavigationGuard {
  confirmCommand: (href: string) => boolean;
  clearCommand: () => void;
}
interface Props extends DocumentScope {
  reply?: string;
  onAccessDenied?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  navigationGuard?: RefObject<DocumentNavigationGuard | null>;
  navigationPending?: boolean;
  readOnly?: boolean;
}

const endpoint = '/api/ai-chat/documents';
const field = 'block w-full min-w-0 rounded-lg border border-slate-400 bg-white px-3 py-2 text-base text-slate-950';
const button = 'min-h-11 rounded-lg border border-slate-400 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-50';
const maxContent = 32_000;

// Browsers without the Navigation API still support link capture and beforeunload.
function guardDocumentNavigation(guard?: RefObject<DocumentNavigationGuard | null>) {
  type NavigationEvent = Event & { destination: { url: string; sameDocument: boolean } };
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  const confirmLeave = () => window.confirm('Leave this page and discard your unsaved PARIS document changes?');
  const changesPage = (url: URL) => url.origin !== location.origin || url.pathname !== location.pathname || url.search !== location.search;
  let approvedLink: string | null = null;
  let approvedCommand: string | null = null;
  if (guard) {
    guard.current = {
      confirmCommand(href) {
        const url = new URL(href, location.href);
        approvedCommand = null;
        if (!changesPage(url)) return true;
        if (!confirmLeave()) return false;
        approvedCommand = url.href;
        return true;
      },
      clearCommand() { approvedCommand = null; },
    };
  }
  let allowUnload = false;
  let approvalTimer: number | undefined;
  const click = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || !changesPage(url)) return;
    if (!confirmLeave()) {
      event.preventDefault();
      event.stopImmediatePropagation(); // Prevent Next Link from committing a client-side transition.
      return;
    }
    approvedLink = url.href;
    window.clearTimeout(approvalTimer);
    approvalTimer = window.setTimeout(() => { approvedLink = null; allowUnload = false; }, 2_000);
  };
  const navigate = (event: Event) => {
    const { destination } = event as NavigationEvent;
    if (!destination || !changesPage(new URL(destination.url))) return;
    const approved = approvedLink === destination.url || approvedCommand === destination.url;
    approvedCommand = null;
    approvedLink = null;
    if (!destination.sameDocument) {
      allowUnload = approved;
      return;
    }
    if (event.cancelable && !approved && !confirmLeave()) event.preventDefault();
  };
  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (allowUnload) { allowUnload = false; return; }
    event.preventDefault();
    event.returnValue = true;
  };
  document.addEventListener('click', click, true);
  navigation?.addEventListener('navigate', navigate);
  window.addEventListener('beforeunload', beforeUnload);
  return () => {
    if (guard) guard.current = null;
    window.clearTimeout(approvalTimer);
    document.removeEventListener('click', click, true);
    navigation?.removeEventListener('navigate', navigate);
    window.removeEventListener('beforeunload', beforeUnload);
  };
}

export function ParisDocuments({ conversationId, surface, page, subjectId, reply, onAccessDenied, onDirtyChange, navigationGuard, navigationPending = false, readOnly = false }: Props) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [listed, setListed] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [nextHistoryOffset, setNextHistoryOffset] = useState<number | null>(null);
  const [current, setCurrent] = useState<ChatDocument | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [preview, setPreview] = useState<ChatDocument | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [proposal, setProposal] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);

  const scope = { conversationId, surface, page, ...(subjectId ? { subjectId } : {}) };
  const dirty = current !== null && (current.title !== title || current.content !== content);
  const combined = content ? content + '\n\n' + proposal : proposal;
  // Install the guard in the commit phase, before the newly dirty editor is
  // visible or its parent is notified. A passive effect leaves a window in
  // which an asynchronously restored draft can be lost on navigation.
  useLayoutEffect(() => {
    if (!dirty) {
      onDirtyChange?.(false);
      return;
    }
    const removeNavigationGuard = guardDocumentNavigation(navigationGuard);
    onDirtyChange?.(true);
    return () => {
      removeNavigationGuard();
      onDirtyChange?.(false);
    };
  }, [dirty, onDirtyChange, navigationGuard]);

  function edit(document: ChatDocument, history: Version[], historyOffset: number | null = null) {
    setCurrent(document);
    setTitle(document.title);
    setContent(document.content);
    setVersions(history);
    setNextHistoryOffset(historyOffset);
    setPreview(null);
    setProposal('');
    setConflict(false);
  }

  function startDraft() {
    edit({ id: crypto.randomUUID(), title: '', content: '', version: 0, updatedAt: '' }, []);
    setNotice('');
  }

  // A single request owns the editor until it settles. An unmount cancels it
  // before a response can populate the next signed-in chat.
  async function request(work: (signal: AbortSignal) => Promise<void>, attemptedRestore?: ChatDocument) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setNotice('');
    const deadline = window.setTimeout(() => controller.abort('timeout'), 20_000);
    try {
      await work(controller.signal);
    } catch (error) {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
      if (error instanceof Response && (error.status === 401 || error.status === 403 ||
          (error.status === 409 && (await error.json().catch(() => null))?.code === 'workspace_changed'))) {
        onAccessDenied?.();
        setNotice('Your session no longer has access to these documents. Sign in to the original account to continue.');
      } else if (error instanceof Response && error.status === 409) {
        if (attemptedRestore) {
          setTitle(attemptedRestore.title);
          setContent(attemptedRestore.content);
          setPreview(null);
        }
        setConflict(true);
        setNotice('A newer version exists. Your draft is still here. Save it as a separate document or load the latest version.');
      } else {
        setNotice('PARIS could not confirm the request. Your draft is still available. Try again.');
      }
    } finally {
      window.clearTimeout(deadline);
      active.current = null;
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') setBusy(false);
    }
  }

  async function read<T>(query: Record<string, string>, signal: AbortSignal): Promise<T> {
    const params = new URLSearchParams({ ...scope, ...query });
    const response = await fetch(endpoint + '?' + params, { credentials: 'same-origin', cache: 'no-store', signal });
    if (!response.ok) throw response;
    const result = await response.json() as T;
    signal.throwIfAborted();
    return result;
  }

  function list(offset = 0) {
    void request(async (signal) => {
      const result = await read<{ documents: DocumentSummary[]; nextOffset: number | null }>({ offset: String(offset) }, signal);
      setDocuments((previous) => offset
        ? [...previous, ...result.documents.filter((document) => !previous.some((item) => item.id === document.id))]
        : result.documents);
      setNextOffset(result.nextOffset);
      setListed(true);
    });
  }

  function openDocument(id: string, version?: number, historyOffset?: number) {
    void request(async (signal) => {
      const query: Record<string, string> = { documentId: id };
      if (version) query.version = String(version);
      if (historyOffset) query.historyOffset = String(historyOffset);
      const result = await read<{ document: ChatDocument; versions: Version[]; nextHistoryOffset: number | null }>(query, signal);
      if (historyOffset) {
        setVersions((existing) => [...existing, ...result.versions.filter((v) => !existing.some((item) => item.version === v.version))]);
        setNextHistoryOffset(result.nextHistoryOffset);
        return;
      }
      if (version) { setPreview(result.document); return; }
      edit(result.document, result.versions, result.nextHistoryOffset);
    });
  }

  function save(restoring?: ChatDocument) {
    if (!current) return;
    void request(async (signal) => {
      const response = await fetch(endpoint, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scope, documentId: current.id, expectedVersion: current.version,
          title: restoring?.title ?? title.trim(), content: restoring?.content ?? content }),
      });
      if (!response.ok) throw response;
      const { document } = await response.json() as { document: ChatDocument };
      signal.throwIfAborted();
      setDocuments((items) => [document, ...items.filter((item) => item.id !== document.id)]);
      edit(document, [{ version: document.version, updatedAt: document.updatedAt }, ...versions.filter((v) => v.version !== document.version)], nextHistoryOffset);
      setNotice(restoring ? 'Restored version ' + restoring.version + ' as version ' + document.version + '.' : 'Saved version ' + document.version + '.');
    }, restoring);
  }

  return (
    <section className="min-w-0 rounded-xl border border-slate-300 bg-white p-3 text-slate-950" aria-label="Conversation documents">
      <button type="button" className={button} aria-expanded={expanded} aria-controls={panelId}
        onClick={() => { setExpanded(!expanded); if (!expanded && !listed) list(); }}>
        Documents
      </button>
      <div id={panelId} hidden={!expanded} className="mt-2 space-y-3">
        <fieldset disabled={busy || navigationPending} className="min-w-0 space-y-3" aria-busy={busy}>
          <div className="flex flex-wrap gap-2">
            <button className={button} type="button" onClick={() => list()}>Refresh list</button>
            {!readOnly && <button className={button} type="button" disabled={dirty} onClick={startDraft}>New document</button>}
          </div>
          {listed && !documents.length && !current && <p className="text-sm">No saved documents in this conversation.</p>}
          {documents.length > 0 && (
            <label className="block text-sm font-semibold">Saved documents
              <select className={field} value={current?.version ? current.id : ''} disabled={dirty} onChange={(event) => { if (event.target.value) openDocument(event.target.value); }}>
                <option value="" disabled>Choose a document</option>
                {documents.map((doc) => <option value={doc.id} key={doc.id}>{doc.title}</option>)}
              </select>
            </label>
          )}
          {nextOffset != null && <button className={button} type="button" onClick={() => list(nextOffset)}>More documents</button>}
          {current && <>
            <label className="block text-sm font-semibold">Document title
              <input readOnly={readOnly} className={field} maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <label className="block text-sm font-semibold">Document text
              <textarea readOnly={readOnly} className={field} rows={6} maxLength={maxContent} value={content} onChange={(event) => setContent(event.target.value)} />
            </label>
            {!readOnly && reply && !proposal && <button type="button" className={button} onClick={() => setProposal(reply)}>Review latest PARIS reply</button>}
            {proposal && (
              <div className="space-y-2 border-l-2 border-brand-blue-600 pl-3">
                <p className="text-sm font-semibold">Proposed addition</p>
                <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm">{proposal}</p>
                <div className="flex flex-wrap gap-2">
                  <button className={button} type="button" disabled={combined.length > maxContent} onClick={() => { setContent(combined); setProposal(''); setNotice('Reply added to draft. Save to keep this change.'); }}>Add reply to draft</button>
                  <button className={button} type="button" onClick={() => setProposal('')}>Dismiss</button>
                </div>
                {combined.length > maxContent && <p className="text-sm">This addition would exceed the 32,000-character limit.</p>}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {!readOnly && <button type="button" className={button} disabled={!dirty || !title.trim() || !content.trim() || conflict} onClick={() => save()}>Save document</button>}
              {dirty && !conflict && <button type="button" className={button} onClick={() => { edit(current, versions, nextHistoryOffset); setNotice('Draft changes discarded.'); }}>Discard draft changes</button>}
            </div>
            {conflict && <div className="flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => {
                const copy = { ...current, id: crypto.randomUUID(), title: '', content: '', version: 0, updatedAt: '' };
                setCurrent(copy); setVersions([]); setNextHistoryOffset(null); setPreview(null); setConflict(false); setNotice('Draft copied. Save to create a separate document.');
              }}>Keep as new draft</button>
              <button type="button" className={button} onClick={() => openDocument(current.id)}>Discard draft and load latest</button>
            </div>}
            {current.version > 0 && <p className="text-sm">Current version {current.version}</p>}
            {versions.some((v) => v.version !== current.version) && (
              <label className="block text-sm font-semibold">Version history
                <select className={field} value={preview?.version ?? ''} disabled={dirty || conflict} onChange={(event) => {
                  if (event.target.value) openDocument(current.id, Number(event.target.value)); else setPreview(null);
                }}>
                  <option value="">Choose an earlier version</option>
                  {versions.filter((v) => v.version !== current.version).map((v) => <option key={v.version} value={v.version}>Version {v.version}</option>)}
                </select>
              </label>
            )}
            {nextHistoryOffset != null && <button type="button" className={button} onClick={() => openDocument(current.id, undefined, nextHistoryOffset)}>More versions</button>}
            {preview && <div className="space-y-2 rounded-lg border border-slate-300 p-3">
              <h3 className="break-words font-semibold">Version {preview.version} · {preview.title}</h3>
              <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm">{preview.content}</p>
              {!readOnly && <button className={button} type="button" disabled={dirty || conflict} onClick={() => save(preview)}>Restore as new version</button>}
            </div>}
          </>}
        </fieldset>
        <p className="text-sm" role="status">{busy ? 'Loading documents…' : notice}</p>
      </div>
    </section>
  );
}
