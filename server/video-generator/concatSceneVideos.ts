import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

function listEntry(file:string) {
  if (/[\r\n\0]/.test(file)) throw new Error('Invalid scene filename');
  return "file '" + path.resolve(file).replaceAll("'", "'\\''") + "'";
}

/** Re-encode a local sequence once. Never interpolate a filename into a shell. */
export async function concatSceneVideos(scenePaths:string[], outputPath:string, tempDir:string): Promise<void> {
  if (!scenePaths.length) throw new Error('No scene videos to concatenate');
  const list=scenePaths.map(listEntry).join('\n');
  const work=await fs.mkdtemp(path.join(tempDir,'concat-'));
  const manifest=path.join(work,'list.txt');
  const result=path.join(work,'final.mp4');
  try {
    await fs.writeFile(manifest,list+'\n');
    execFileSync('ffmpeg',['-nostdin','-loglevel','error','-y','-f','concat','-safe','0','-protocol_whitelist','file',
      '-i',manifest,'-c:v','libx264','-crf','22','-preset','fast','-pix_fmt','yuv420p','-c:a','aac','-b:a','128k','-ar','48000',
      '-movflags','+faststart',result],{timeout:600000});
    const duration=Number(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=duration',
      '-of','default=nw=1:nk=1',result],{encoding:'utf8',timeout:30000}).trim());
    if (!Number.isFinite(duration) || duration<=0) throw new Error('Invalid concatenated video');
    await fs.copyFile(result,outputPath);
  } finally {
    await fs.rm(work,{recursive:true,force:true});
  }
}
