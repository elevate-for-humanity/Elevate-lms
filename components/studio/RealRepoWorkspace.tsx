'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  File,
  FolderOpen,
  GitBranch,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Square,
  Terminal,
  Upload,
} from 'lucide-react';

const terminalStorageKey = 'elevate.studio.terminal.v1';
function savedTerminalId() {
  try {
    return window.sessionStorage.getItem(terminalStorageKey) || '';
  } catch {
    return '';
  }
}
function rememberTerminal(id: string) {
  try {
    if (id) window.sessionStorage.setItem(terminalStorageKey, id);
    else window.sessionStorage.removeItem(terminalStorageKey);
  } catch {
    /* Reconnection still works within this mounted view. */
  }
}

type TreeNode = {
  name: string;
  path: string;
  type: 'file' | 'directory';
  children?: TreeNode[];
};

type RepoFile = {
  path: string;
  content: string;
  sha: string;
  repo?: string;
  branch?: string;
};

export interface RealRepoWorkspaceProps {
  onOutput?: (output: string) => void;
  onFileChange?: (files: TreeNode[]) => void;
  className?: string;
}

export default function RealRepoWorkspace({
  onOutput,
  onFileChange,
  className = '',
}: RealRepoWorkspaceProps) {
  const [mobilePane, setMobilePane] = useState<'files' | 'editor' | 'terminal'>('terminal');
  const [pushing, setPushing] = useState(false);
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [repo, setRepo] = useState('Elevate-lms');
  const [branch, setBranch] = useState('main');
  const [activePath, setActivePath] = useState('');
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [sha, setSha] = useState('');
  const [status, setStatus] = useState('Connecting repository…');
  const [saving, setSaving] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [runtimeReady, setRuntimeReady] = useState(false);
  const [repositoryConnected, setRepositoryConnected] = useState(false);
  const [signInRequired, setSignInRequired] = useState(false);
  const [terminalInterrupted, setTerminalInterrupted] = useState(false);
  const [reconnect, setReconnect] = useState(0);
  const [running, setRunning] = useState(false);
  const [terminalInput, setTerminalInput] = useState('');
  const [terminalOutput, setTerminalOutput] = useState<string[]>([]);
  const terminalRef = useRef<HTMLDivElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const terminalSessionRef = useRef('');
  const cursorRef = useRef(0);
  const terminalStateRef = useRef('');

  const dirty = content !== savedContent;

  // Never replay a write after a rejected session. Keep the editor and saved
  // terminal mounted while the operator signs in in a separate tab.
  const studioFetch = useCallback(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetch(input, { ...init, credentials: 'same-origin' });
    if (response.status === 401) {
      setSignInRequired(true);
      setRuntimeReady(false);
      setRepositoryConnected(false);
      setStatus('Sign in to reconnect');
    }
    return response;
  }, []);

  const output = useCallback(
    (line: string) => {
      setTerminalOutput((previous) => [...previous, line]);
      onOutput?.(line);
    },
    [onOutput],
  );

  const refreshTree = useCallback(async () => {
    try {
      const response = await studioFetch('/api/admin/dev-studio/files?source=container', {
        cache: 'no-store',
        signal: AbortSignal.timeout(30000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      const nextTree = Array.isArray(data.tree) ? data.tree : [];
      setTree(nextTree);
      setRepo(data.repo || 'Elevate-lms');
      setBranch(data.branch || 'main');
      setStatus('Repository connected');
      onFileChange?.(nextTree);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Repository unavailable';
      setStatus(message);
      output(`Repository error: ${message}`);
    }
  }, [onFileChange, output, studioFetch]);

  // Sync and terminal recovery own initialization. Listing files before the
  // runtime is ready races the initial durable repository checkpoint.
  useEffect(() => {
    if (repositoryConnected) void refreshTree();
  }, [repositoryConnected, refreshTree]);

  useEffect(() => {
    let cancelled = false,
      polling = false,
      disconnected = false,
      authRejected = false;
    setRepositoryConnected(false);
    const request = async (body: Record<string, unknown>) => {
      const response = await studioFetch('/api/admin/dev-studio/runtime', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(body.operation === 'repository-sync' ? 120000 : 30000),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          (body.operation === 'repository-sync' ? result.message : undefined) ||
            result.error ||
            `HTTP ${response.status}`,
        );
      return result;
    };
    const read = async (sessionId: string) => {
      const response = await studioFetch(
        `/api/admin/dev-studio/runtime?operation=terminal-output&sessionId=${encodeURIComponent(sessionId)}&after=${cursorRef.current}`,
        { cache: 'no-store', signal: AbortSignal.timeout(20000) },
      );
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 404) {
          rememberTerminal('');
          terminalSessionRef.current = '';
        }
        if (response.status === 401 || response.status === 403) {
          authRejected = true;
          setRepositoryConnected(false);
        }
        throw new Error(result.error || `HTTP ${response.status}`);
      }
      if (cancelled) return;
      if (result.recovery?.truncated)
        output('Earlier terminal output exceeded the saved history limit.');
      for (const entry of result.output ?? []) output(String(entry.data));
      cursorRef.current = result.cursor ?? cursorRef.current;
      const state = String(result.state || (result.exitCode == null ? 'running' : 'exited'));
      const interrupted = state === 'interrupted' || (state === 'exited' && Boolean(result.state));
      setTerminalInterrupted(interrupted);
      setRuntimeReady(state === 'running');
      if (interrupted && terminalStateRef.current !== state)
        output(
          'Previous terminal process ended. Saved output is restored; start a new shell to continue. Commands have not been repeated.',
        );
      terminalStateRef.current = state;
      if (state === 'closed' || (state === 'exited' && !result.state)) {
        rememberTerminal('');
        terminalSessionRef.current = '';
      }
      disconnected = false;
    };
    void (async () => {
      const saved = savedTerminalId();
      try {
        if (saved) {
          terminalSessionRef.current = saved;
          await read(saved);
          if (!cancelled) setRepositoryConnected(true);
          return;
        }
        await request({
          operation: 'repository-sync',
          repoUrl: 'https://github.com/elevate-for-humanity/Elevate-lms.git',
          branch: 'main',
        });
        if (!cancelled) setRepositoryConnected(true);
        const session = await request({ operation: 'terminal-create' });
        if (!session.id) throw new Error('Studio terminal session missing');
        if (cancelled) {
          await request({ operation: 'terminal-stop', sessionId: session.id });
          return;
        }
        terminalSessionRef.current = session.id;
        rememberTerminal(session.id);
        cursorRef.current = 0;
        terminalStateRef.current = 'running';
        setTerminalInterrupted(false);
        setRuntimeReady(true);
        output('Existing Studio container connected to Elevate-lms.');
      } catch (error) {
        if (!cancelled) {
          setRuntimeReady(false);
          disconnected = true;
          output(
            `Runtime unavailable: ${error instanceof Error ? error.message : 'Connection failed'}`,
          );
        }
      }
    })();
    const timer = window.setInterval(async () => {
      const id = terminalSessionRef.current;
      if (cancelled || polling || authRejected || !id) return;
      polling = true;
      try {
        await read(id);
      } catch (error) {
        if (!cancelled) {
          setRuntimeReady(false);
          if (!disconnected)
            output(
              `Terminal disconnected; reconnecting to the same session: ${error instanceof Error ? error.message : 'Unknown error'}`,
            );
          disconnected = true;
        }
      } finally {
        polling = false;
      }
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      terminalSessionRef.current = '';
    };
  }, [output, reconnect, studioFetch]);

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
  }, [terminalOutput]);

  async function openFile(path: string) {
    setConfirmation('');
    setStatus(`Opening ${path}…`);
    try {
      const response = await studioFetch(
        `/api/admin/dev-studio/files?source=container&path=${encodeURIComponent(path)}`,
        {
          cache: 'no-store',
        },
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      const file = data as RepoFile;
      setActivePath(file.path);
      setMobilePane('editor');
      setContent(file.content || '');
      setSavedContent(file.content || '');
      setSha(file.sha || '');
      setStatus(`Editing ${file.path}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Open failed';
      setStatus(message);
      output(`Open failed: ${message}`);
    }
  }

  async function pushContainerCommits() {
    setPushing(true);
    try {
      const stateResponse = await studioFetch('/api/admin/dev-studio/files?source=container', {
        cache: 'no-store',
      });
      const state = await stateResponse.json();
      if (!stateResponse.ok || !/^[a-f0-9]{40}$/.test(state.commitSha || ''))
        throw new Error('Refresh the container repository before pushing.');
      if (
        !window.confirm(
          `Push committed revision ${state.commitSha.slice(0, 12)} from the container to ${state.repo}, branch ${state.branch}? Uncommitted edits are not included.`,
        )
      )
        return;
      const confirmation =
        state.branch === 'main'
          ? window.prompt('Type CONFIRM PUSH to publish this revision to main.')
          : undefined;
      if (state.branch === 'main' && confirmation !== 'CONFIRM PUSH') return;
      const response = await studioFetch('/api/admin/dev-studio/runtime', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          operation: 'repository-push',
          branch: state.branch,
          expectedSha: state.commitSha,
          confirmation,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.verified)
        throw new Error(result.error || 'GitHub push was not verified.');
      setStatus(`GitHub verified ${result.sha.slice(0, 12)}`);
      output(`GitHub push verified: ${result.branch} at ${result.sha}.`);
      await refreshTree();
    } catch (error) {
      output(error instanceof Error ? error.message : 'GitHub push failed.');
    } finally {
      setPushing(false);
    }
  }

  async function saveFile() {
    if (!activePath || !dirty) return;
    setSaving(true);
    setStatus(`Committing ${activePath}…`);
    try {
      const updating = Boolean(sha);
      const response = await studioFetch('/api/admin/dev-studio/files', {
        method: updating ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: activePath,
          content,
          ...(branch === 'main' ? { confirmation } : {}),
          ...(updating ? { sha } : {}),
          message: `${updating ? 'chore: update' : 'chore: create'} ${activePath} via Dev Studio`,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      setSha(data.sha || sha);
      setSavedContent(content);
      setConfirmation('');
      setStatus(`Committed ${activePath}`);
      output(`✓ committed ${activePath}`);
      await refreshTree();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Save failed';
      setStatus(message);
      output(`Save failed: ${message}`);
    } finally {
      setSaving(false);
    }
  }

  function newFile() {
    const path = window.prompt('Repository path for the new file:');
    if (!path?.trim()) return;
    setActivePath(path.trim().replace(/^\/+/, ''));
    setContent('');
    setSavedContent('__new_file__');
    setSha('');
    setStatus('New file — edit and commit');
  }

  async function uploadFile(file: globalThis.File) {
    if (file.size > 512 * 1024) {
      setStatus('Upload exceeds the 512 KB repository editor limit.');
      return;
    }
    const path = window.prompt('Repository path:', `devstudio-uploads/${file.name}`);
    if (!path) return;
    const text = await file.text();
    setActivePath(path.replace(/^\/+/, ''));
    setContent(text);
    setSavedContent('__new_file__');
    setSha('');
    setStatus('Uploaded locally — commit to save');
  }

  async function stageActiveFileInRuntime() {
    if (!runtimeReady || !activePath)
      throw new Error('Connect the runtime and select a file first');
    const response = await studioFetch('/api/admin/dev-studio/runtime', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operation: 'file-write', path: activePath, content }),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || 'Runtime file staging failed');
    return activePath;
  }

  async function runCommand(commandLine: string) {
    const sessionId = terminalSessionRef.current;
    const trimmed = commandLine.trim();
    if (!sessionId || !trimmed || running) return;
    setRunning(true);
    output(`$ ${trimmed}`);
    try {
      const response = await studioFetch('/api/admin/dev-studio/runtime', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operation: 'terminal-input', sessionId, data: trimmed + '\n' }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'Command delivery failed');
    } catch (error) {
      output(`Command failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setRunning(false);
    }
  }

  async function runActiveFile() {
    try {
      const runtimePath = await stageActiveFileInRuntime();
      const extension = runtimePath.split('.').pop()?.toLowerCase();
      if (['js', 'mjs', 'cjs'].includes(extension || '')) {
        await runCommand(`node ${JSON.stringify(runtimePath)}`);
      } else if (['ts', 'tsx'].includes(extension || '')) {
        await runCommand(`npx tsx ${JSON.stringify(runtimePath)}`);
      } else {
        output(`No automatic runner for .${extension || 'unknown'}; use the terminal.`);
      }
    } catch (error) {
      output(`Run failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }

  async function resumeTerminal() {
    const sessionId = terminalSessionRef.current || savedTerminalId();
    if (!sessionId) return;
    try {
      const response = await studioFetch('/api/admin/dev-studio/runtime', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operation: 'terminal-resume', sessionId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Terminal recovery failed');
      terminalSessionRef.current = sessionId;
      rememberTerminal(sessionId);
      terminalStateRef.current = 'running';
      setTerminalInterrupted(false);
      setRuntimeReady(true);
      output('New shell started from the saved directory. Previous commands were not repeated.');
    } catch (error) {
      output(error instanceof Error ? error.message : 'Terminal recovery failed');
    }
  }

  async function stopProcess() {
    const sessionId = terminalSessionRef.current;
    if (!sessionId) return;
    try {
      const response = await studioFetch('/api/admin/dev-studio/runtime', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operation: 'terminal-stop', sessionId }),
      });
      if (!response.ok) throw new Error('Terminal stop failed');
      terminalSessionRef.current = '';
      rememberTerminal('');
      setTerminalInterrupted(false);
      setRuntimeReady(false);
      setRunning(false);
      output('Studio terminal stopped.');
    } catch (error) {
      output(error instanceof Error ? error.message : 'Terminal stop failed');
    }
  }

  function renderTree(nodes: TreeNode[], depth = 0) {
    return nodes.map((node) => (
      <div key={node.path}>
        <button
          type="button"
          aria-expanded={node.type === 'directory' ? expanded.has(node.path) : undefined}
          onClick={() =>
            node.type === 'file'
              ? void openFile(node.path)
              : setExpanded((previous) => {
                  const next = new Set(previous);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                })
          }
          className={`flex w-full items-center gap-1.5 truncate px-2 py-1 text-left text-base hover:bg-slate-100 ${
            activePath === node.path ? 'bg-blue-100 text-slate-950' : 'text-slate-900'
          } ${node.type === 'directory' ? 'cursor-default text-slate-700' : ''}`}
          style={{ paddingLeft: 8 + depth * 12 }}
          title={node.path}
        >
          {node.type === 'directory' ? (
            <FolderOpen className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <File className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="truncate">{node.name}</span>
        </button>
        {node.type === 'directory' && expanded.has(node.path) && node.children?.length
          ? renderTree(node.children, depth + 1)
          : null}
      </div>
    ));
  }

  return (
    <div
      className={`flex h-full min-h-0 flex-col overflow-hidden bg-white text-slate-900 ${className}`}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-2 py-1.5">
        <GitBranch className="h-3.5 w-3.5 text-emerald-800" />
        <span className="max-w-[42vw] truncate text-base text-slate-700">
          {repo} · {branch}
        </span>
        <span className="ml-auto max-w-[30vw] truncate text-base text-slate-600">{status}</span>
        <button
          type="button"
          onClick={newFile}
          className="rounded p-1.5 hover:bg-slate-100"
          title="New file"
        >
          <File className="h-3.5 w-3.5" />
        </button>
        <input
          ref={uploadRef}
          type="file"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadFile(file);
            event.currentTarget.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => uploadRef.current?.click()}
          className="rounded p-1.5 hover:bg-slate-100"
          title="Upload"
        >
          <Upload className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void refreshTree()}
          className="rounded p-1.5 hover:bg-slate-100"
          title="Refresh"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={
            !dirty ||
            !activePath ||
            saving ||
            (branch === 'main' && confirmation !== 'CONFIRM PUSH')
          }
          onClick={() => void saveFile()}
          className="inline-flex h-7 items-center gap-1 rounded bg-blue-100 px-2 text-base text-slate-950 disabled:opacity-40"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          Commit
        </button>
        <button
          type="button"
          disabled={!runtimeReady || !activePath || saving}
          onClick={() =>
            void stageActiveFileInRuntime()
              .then(() => setStatus('Saved in the Studio container; commit separately to deploy.'))
              .catch((e) => setStatus(e.message))
          }
          className="rounded border border-slate-500 px-2 py-1 text-base disabled:opacity-40"
        >
          Save in container
        </button>
        <button
          type="button"
          disabled={!runtimeReady || !activePath || running}
          onClick={() => void runActiveFile()}
          className="inline-flex h-7 items-center gap-1 rounded bg-emerald-100 px-2 text-base text-slate-950 disabled:opacity-40"
        >
          <Play className="h-3.5 w-3.5" /> Run
        </button>
        <button
          type="button"
          disabled={!runtimeReady}
          onClick={() => void stopProcess()}
          className="rounded bg-red-100 p-1.5 disabled:opacity-40"
          title="Stop"
        >
          <Square className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-2 py-1">
        <button
          type="button"
          disabled={!runtimeReady || pushing}
          onClick={() => void pushContainerCommits()}
          className="min-h-11 rounded border border-slate-500 px-3 text-base font-semibold disabled:opacity-50"
        >
          {pushing ? 'Verifying push…' : 'Push container commits to GitHub'}
        </button>
      </div>
      <nav aria-label="Container panes" className="flex shrink-0 gap-1 p-1 lg:hidden">
        {(['files', 'editor', 'terminal'] as const).map((pane) => (
          <button
            key={pane}
            type="button"
            aria-pressed={mobilePane === pane}
            onClick={() => setMobilePane(pane)}
            className="min-h-11 flex-1 rounded px-3 text-base font-semibold capitalize aria-pressed:bg-slate-700"
          >
            {pane}
          </button>
        ))}
      </nav>
      {signInRequired && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 border-b border-amber-700 bg-amber-50 px-3 py-3 text-base text-amber-950"
        >
          <span>
            Your Admin session needs sign-in. Your editor and saved terminal are kept here.
          </span>
          <a
            href="/login?redirect=%2Fstudio%2Frepository"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            Sign in to Admin
          </a>
          <button
            type="button"
            onClick={() => {
              setSignInRequired(false);
              setReconnect((value) => value + 1);
            }}
            className="rounded border border-amber-300 px-3 py-1"
          >
            Reconnect after sign-in
          </button>
        </div>
      )}
      {dirty && branch === 'main' && (
        <label className="flex items-center gap-2 bg-slate-50 px-3 py-2 text-base text-slate-950">
          To commit to main, type CONFIRM PUSH
          <input
            aria-label="Main commit confirmation"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            className="rounded border border-slate-500 bg-white p-2 text-slate-950"
          />
        </label>
      )}
      <div className={`${mobilePane === 'terminal' ? 'hidden' : 'flex'} min-h-0 flex-1 lg:flex`}>
        <aside
          className={`${mobilePane === 'files' ? 'block' : 'hidden'} w-full shrink-0 overflow-y-auto border-r border-slate-200 bg-slate-50 py-1 lg:block lg:w-64`}
        >
          {tree.length ? (
            renderTree(tree)
          ) : (
            <div className="px-3 py-4 text-base text-slate-600">Repository tree unavailable.</div>
          )}
        </aside>
        <section
          className={`${mobilePane === 'editor' ? 'block' : 'hidden'} min-w-0 flex-1 overflow-hidden lg:block`}
        >
          {activePath ? (
            <div className="flex h-full flex-col">
              <div className="shrink-0 border-b border-slate-200 px-3 py-1 text-base text-slate-700">
                {activePath}
                {dirty ? ' • uncommitted' : ''}
              </div>
              <textarea
                value={content}
                onChange={(event) => {
                  setContent(event.target.value);
                  setConfirmation('');
                }}
                spellCheck={false}
                className="min-h-0 flex-1 resize-none bg-white p-3 font-mono text-base leading-5 text-slate-900 outline-none"
                placeholder="// Edit the real Elevate-lms repository here"
              />
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-base text-slate-600">
              Select a repository file.
            </div>
          )}
        </section>
      </div>

      <div
        className={`${mobilePane === 'terminal' ? 'flex flex-1' : 'hidden'} min-h-0 flex-col border-t border-slate-200 bg-white lg:flex lg:h-52 lg:flex-none`}
      >
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1 text-base text-slate-700">
          <Terminal className="h-3.5 w-3.5" />
          Isolated Terminal
          {terminalInterrupted && (
            <button
              type="button"
              onClick={() => void resumeTerminal()}
              className="rounded border border-slate-500 px-2 py-1 text-slate-950"
            >
              Start new shell
            </button>
          )}
          {!runtimeReady && !terminalInterrupted && (
            <button
              type="button"
              onClick={() => setReconnect((value) => value + 1)}
              className="rounded border border-slate-500 px-2 py-1 text-slate-950"
            >
              Reconnect terminal
            </button>
          )}
          <span className="text-slate-600">
            {runtimeReady
              ? 'runtime ready'
              : terminalInterrupted
                ? 'saved terminal recovered'
                : 'runtime disconnected'}
          </span>
          <button
            type="button"
            onClick={() => setTerminalOutput([])}
            className="ml-auto rounded p-1 hover:bg-slate-100"
            title="Clear"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        </div>
        <div
          ref={terminalRef}
          className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-base leading-5"
        >
          {terminalOutput.map((line, index) => (
            <div
              key={`${index}-${line.slice(0, 30)}`}
              className="whitespace-pre-wrap text-emerald-800"
            >
              {line}
            </div>
          ))}
        </div>
        <form
          className="flex shrink-0 items-center border-t border-slate-200 bg-slate-50 px-2"
          onSubmit={(event) => {
            event.preventDefault();
            const command = terminalInput;
            setTerminalInput('');
            void runCommand(command);
          }}
        >
          <span className="px-1 font-mono text-base text-emerald-800">$</span>
          <input
            value={terminalInput}
            onChange={(event) => setTerminalInput(event.target.value)}
            disabled={!runtimeReady || running}
            className="h-9 min-w-0 flex-1 bg-transparent px-2 font-mono text-base text-slate-950 outline-none disabled:opacity-50"
            placeholder={
              runtimeReady ? 'npm install, node file.js, npx tsx file.ts …' : 'Starting runtime…'
            }
          />
        </form>
      </div>
    </div>
  );
}
