export type StudioEditorFile = { path: string; content: string; sha: string };
type OpenResult = { file: StudioEditorFile; error?: never } | { error: string; file?: never };

/** Keep the displayed file and its writable identity together; only the latest read may replace them. */
export function createStudioEditorFileReader() {
  let version = 0;
  let pending = false;

  return {
    isPending: () => pending,
    cancel() {
      version++;
      pending = false;
    },
    async open(
      path: string,
      read: (path: string) => Promise<unknown>,
      settle: (result: OpenResult) => void,
    ) {
      const request = ++version;
      pending = true;
      let result: OpenResult;
      try {
        const file = (await read(path)) as Partial<StudioEditorFile> | null;
        if (!file || file.path !== path || typeof file.content !== 'string') {
          throw new Error('The container did not return the requested file.');
        }
        if (typeof file.sha !== 'string') {
          throw new Error('The container did not return the file identity.');
        }
        result = { file: { path, content: file.content, sha: file.sha } };
      } catch (error) {
        result = { error: error instanceof Error ? error.message : 'Could not load file' };
      }
      if (request !== version) return;
      pending = false;
      settle(result);
    },
  };
}
