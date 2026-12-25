import fs from 'node:fs';
import path from 'node:path';

const APPS = new Set(['marketing', 'admin', 'lms']);

/** Runtime images are layered by the three app Dockerfiles. App-owned
 * source can use that app's public files or the shared root overlay;
 * a shared component must use shared assets, not another app's tree. */
export function mediaPathForOwner(root, url, owner) {
  if (typeof url !== 'string' || !/^\/images\//.test(url) || url.includes('\\') || url.split('/').some(p => p === '..' || p === '.')) return null;
  const relative = url.slice(1);
  const app = /^apps\/(marketing|admin|lms)\//.exec(owner)?.[1];
  const publicTrees = app && APPS.has(app) ? ['public', `apps/${app}/public`] : ['public'];
  for (const tree of publicTrees) {
    const local=path.join(root,tree,relative);
    try { if (fs.statSync(local).isFile()) return local; } catch { /* absent in this layer */ }
  }
  return null;
}
