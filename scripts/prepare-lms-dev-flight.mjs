import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const relativeRuntime = 'dist/compiled/next-server/app-page.runtime.dev.js';
const originalHash = 'af7582780be6510cb6c51b33b9fc24fb7d506959d8566531ec6a1aa2ccdea6dd';
const correctedHash = '8f53e70b9470f63b85ea22f77ea95d0528db1d31e3ecc34b75ba8abbff16fc94';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Backport facebook/react#37730 into Next 15.5.29's bundled development
// encoder. The serialized Error record and its frame array each need a slot,
// even when the filtered stack has no frames.
export async function prepareLmsDevFlight(packageFile) {
  if (JSON.parse(await readFile(packageFile, 'utf8')).version !== '15.5.29') return;
  const runtime = join(dirname(packageFile), relativeRuntime);
  const source = await readFile(runtime, 'utf8');
  const hash = sha256(source);
  if (hash === correctedHash) return;
  if (hash !== originalHash) throw new Error('Unrecognized Next 15.5.29 LMS development runtime');

  const selector = 'outlineDebugModel(request,{objectLimit:2*key.length+1},{name:counter,message:ref,stack:key,env:env})';
  const corrected = source.replace(selector, selector.replace('length+1', 'length+2'));
  if (sha256(corrected) !== correctedHash) throw new Error('Unexpected LMS Flight backport output');

  // pnpm may hardlink this file to its shared store. Replace the local file
  // atomically so parallel dev launches see a complete, identical runtime.
  const temporary = runtime + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, corrected, { flag: 'wx', mode: (await stat(runtime)).mode });
    await rename(temporary, runtime);
  } finally {
    await rm(temporary, { force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const requireFromApp = createRequire(resolve('package.json'));
  await prepareLmsDevFlight(requireFromApp.resolve('next/package.json'));
}
