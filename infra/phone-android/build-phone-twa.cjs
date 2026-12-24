// Non-interactive Bubblewrap build driver for the Elevate Phone TWA.
// Used by .github/workflows/build-phone-android.yml. Deterministic prompt:
// confirms project regeneration and supplies versionName "1.0.0"; the
// checked-in twa-manifest.json starts at appVersionCode 0 so the CLI's +1
// upgrade lands the release on versionCode 1.
// Env: TWA_WORK_DIR (project dir), JDK_PATH, ANDROID_SDK_PATH,
// BUBBLEWRAP_KEYSTORE_PASSWORD, BUBBLEWRAP_KEY_PASSWORD.
const fs = require('fs');
const path = require('path');

const workDir = process.env.TWA_WORK_DIR;
if (!workDir) throw new Error('TWA_WORK_DIR is required');
process.chdir(workDir);
fs.copyFileSync(path.join(__dirname, 'twa-manifest.json'), path.join(workDir, 'twa-manifest.json'));

const core = require('@bubblewrap/core');
// The default fetch-h2 engine ignores proxy env; node-fetch is the safe
// engine in CI as well.
core.fetchUtils.setFetchEngine('node-fetch');
const {build} = require('@bubblewrap/cli/dist/lib/cmds/build.js');

const config = new core.Config(process.env.JDK_PATH, process.env.ANDROID_SDK_PATH);
const log = new core.ConsoleLog('build');
const prompt = {
  printMessage: (m) => console.info('[bw]', m),
  promptConfirm: async () => true,
  promptInput: async () => '1.0.0',
  promptPassword: async () => {
    throw new Error('password prompt reached despite env passwords');
  },
};

build(config, {
  manifest: path.join(workDir, 'twa-manifest.json'),
  directory: workDir,
}, log, prompt).then(
  (ok) => { console.info('BUILD_RESULT', ok); process.exit(ok ? 0 : 1); },
  (err) => { console.error('BUILD_ERROR', err); process.exit(2); },
);
