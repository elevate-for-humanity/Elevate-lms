import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyBuildDisk} from './run-bounded-build.mjs';
test('stops a build before ENOSPC instead of reporting an occupied slot',()=>{
 for(const availableBytes of [0,1024**3,NaN])assert.throws(()=>verifyBuildDisk({availableBytes}),/Build disk/);
 assert.doesNotThrow(()=>verifyBuildDisk({availableBytes:17*1024**3}));
});

// Validation writes no production bundle and keeps a separate disk floor.
test("validation admits bounded temporary output without weakening build admission",()=>{
 assert.doesNotThrow(()=>verifyBuildDisk({availableBytes:1024**3,requiredBytes:512*1024**2}));
 assert.throws(()=>verifyBuildDisk({availableBytes:256*1024**2,requiredBytes:512*1024**2}),/Build disk/);
 assert.throws(()=>verifyBuildDisk({availableBytes:1024**3}),/Build disk/);
});
