import { constants } from 'node:fs';
import { lstat, open, mkdir, unlink, rmdir } from 'node:fs/promises';
import { dirname, join, resolve, parse, relative, isAbsolute, sep } from 'node:path';

export const TEMPLATE_FILES = Object.freeze([
  '.gitignore', 'CODE_OF_CONDUCT.md', 'CONTRIBUTING.md', 'LICENSE', 'README.md', 'SECURITY.md',
  'docs/ARCHITECTURE.md', 'docs/LAUNCH-CHECKLIST.md', 'docs/VALIDATION.md',
  'package.json', 'scripts/build.mjs', 'site.config.json',
  'src/config.mjs', 'src/render.mjs', 'src/server.mjs',
  'test/build.test.mjs', 'test/integration.test.mjs', 'test/server.test.mjs',
]);
const MAX_FILE = 256 * 1024;
const MAX_TOTAL = 1024 * 1024;
const CONFIG = JSON.stringify({
  name: 'My SaaS',
  description: 'A starter landing page for your product. Replace this sample before launch.',
  siteUrl: 'https://example.test',
  indexable: false,
}, null, 2) + '\n';

class InitError extends Error {}
function fail(message) { throw new InitError(message); }
const utf8 = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});

function localPath(value) {
  if (typeof value !== 'string' || !value || value.length > 4096 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value) || /^[\\/]{2}/.test(value)) fail('Expected an ordinary local path');
  const win = process.platform === 'win32';
  if (!win && (value.includes('\\') || value.includes(':'))) fail('Ambiguous local path');
  if (win) {
    const rest = value.replace(/^[a-z]:[\\/]/i,'');
    if (rest.includes(':') || /^[\\/]/.test(rest)) fail('Ambiguous local path');
    for (const segment of rest.split(/[\\/]/)) {
      if (!segment || segment === '.' || segment === '..') continue;
      if (/[<>:"|?*]/.test(segment) || /[ .]$/.test(segment) ||
          /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(segment)) fail('Ambiguous local path');
    }
  }
  return resolve(value);
}

async function stat(path) {
  try { return await lstat(path,{bigint:true}); }
  catch (error) { if(error.code === 'ENOENT') return null; throw error; }
}
const sameIdentity = (a,b) => a && b && a.dev === b.dev && a.ino === b.ino;
const safeDir = s => s && s.isDirectory() && !s.isSymbolicLink();
const safeFile = s => s && s.isFile() && !s.isSymbolicLink() && s.nlink === 1n;
const sameFile = (a,b) => safeFile(a) && safeFile(b) && sameIdentity(a,b) &&
  ['size','mtimeNs','ctimeNs'].every(k=>a[k]===b[k]);

async function directories(path) {
  const parent=dirname(path);
  if(parent!==path) await directories(parent);
  const s=await stat(path);
  if(!safeDir(s)) fail('Path ancestors must be existing real directories');
  return s;
}
function within(root,path) {
  const r=relative(root,path);
  return !r || (!isAbsolute(r) && r !== '..' && !r.startsWith('..'+sep));
}

async function sourceFile(path,limit,read=true) {
  await directories(dirname(path));
  const before=await stat(path);
  if(!safeFile(before)) fail('Template entries must be single-link regular files');
  if(before.size>BigInt(limit)) fail('Template exceeds its byte limit');
  if(!read) return {size:Number(before.size),content:null};
  const file=await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW??0) | (constants.O_NONBLOCK??0));
  try {
    const opened=await file.stat({bigint:true});
    if(!sameFile(before,opened)) fail('Template changed during open');
    const buf=Buffer.alloc(limit+1);
    let count=0;
    while(count<buf.length) {
      const {bytesRead}=await file.read(buf,count,buf.length-count,count);
      if(!bytesRead) break;
      count+=bytesRead;
    }
    const after=await file.stat({bigint:true}), final=await stat(path);
    if(count>limit || BigInt(count)!==opened.size || !sameFile(opened,after) || !sameFile(after,final)) fail('Template changed or exceeded its byte limit');
    let content;
    try { content=utf8.decode(buf.subarray(0,count)); } catch { fail('Template files must contain valid UTF-8'); }
    return {size:count,content};
  } finally { await file.close(); }
}

async function verifyOwnedDirectories(parent, createdDirs) {
  const parentNow=await directories(parent);
  if(!sameIdentity(parentNow,createdDirs[0]?.parentIdentity)) fail('Destination parent changed');
  for(const entry of createdDirs) {
    if(!safeDir(await stat(entry.path)) || !sameIdentity(entry.identity,await stat(entry.path))) fail('Destination directory changed');
  }
}

async function cleanup(parent,createdDirs,createdFiles) {
  if(!createdDirs.length) return true;
  try {
    await verifyOwnedDirectories(parent,createdDirs);
    for(const entry of [...createdFiles].reverse()) {
      const current=await stat(entry.path);
      if(!safeFile(current) || !sameIdentity(entry.identity,current)) return false;
      await unlink(entry.path);
    }
    for(const entry of [...createdDirs].reverse()) {
      const current=await stat(entry.path);
      if(!safeDir(current) || !sameIdentity(entry.identity,current)) return false;
      await rmdir(entry.path);
    }
    return true;
  } catch { return false; }
}

/**
 * Copy a reviewed local Voss Launch Kit v0.1.0 checkout into a new directory.
 * No scripts, network, Git, or copied GitHub workflows are executed.
 * Assumes ordinary local filesystem and no concurrent hostile path mutation.
 */
export async function initProject({template,dest}={}) {
  const createdDirs=[],createdFiles=[];
  let parent;
  try {
    const source=localPath(template), target=localPath(dest);
    parent=dirname(target);
    if(source===parse(source).root || target===parse(target).root || within(source,target) || within(target,source)) fail('Template and destination must be separate non-root directories');
    await directories(source);
    const parentIdentity=await directories(parent);
    if(await stat(target)) fail('Destination must not exist');
    // Stage all content before modifying destination. Do not read the source
    // site config contents: only validate its fixed entry and install defaults.
    const marker=await sourceFile(join(source,'package.json'),MAX_FILE);
    let pkg;
    try { pkg=JSON.parse(marker.content); } catch { fail('Template package marker is invalid'); }
    if(pkg?.name!=='@vossbrands/launch-kit' || pkg?.version!=='0.1.0') fail('Template must be Voss Launch Kit version 0.1.0');
    const staged=new Map();
    let total=marker.size;
    for(const name of TEMPLATE_FILES) {
      if(name==='package.json') { staged.set(name,marker.content); continue; }
      const limit=Math.min(MAX_FILE,MAX_TOTAL-total);
      const entry=await sourceFile(join(source,...name.split('/')),limit,name!=='site.config.json');
      total+=entry.size;
      staged.set(name,name==='site.config.json'?CONFIG:entry.content);
    }
    if([...staged.values()].reduce((sum,value)=>sum+Buffer.byteLength(value),0)>MAX_TOTAL) fail('Template exceeds total byte limit');
    if(!sameIdentity(parentIdentity,await directories(parent))) fail('Destination parent changed');
    await mkdir(target,{mode:0o755}); // exclusive by default
    const rootIdentity=await stat(target);
    if(!safeDir(rootIdentity)) fail('Destination directory could not be verified');
    createdDirs.push({path:target,identity:rootIdentity,parentIdentity});
    for(const dir of ['docs','scripts','src','test']) {
      await verifyOwnedDirectories(parent,createdDirs);
      const path=join(target,dir);
      await mkdir(path,{mode:0o755});
      const identity=await stat(path);
      if(!safeDir(identity)) fail('Destination directory could not be verified');
      createdDirs.push({path,identity});
    }
    for(const [name,content] of staged) {
      await verifyOwnedDirectories(parent,createdDirs);
      const path=join(target,...name.split('/'));
      const file=await open(path,'wx',0o644);
      try {
        const identity=await file.stat({bigint:true});
        if(!safeFile(identity)) fail('Destination file could not be verified');
        createdFiles.push({path,identity});
        await file.writeFile(content,'utf8');
      } finally { await file.close(); }
    }
    return {files:[...TEMPLATE_FILES],count:TEMPLATE_FILES.length};
  } catch(error) {
    const cleaned=await cleanup(parent,createdDirs,createdFiles);
    if(!cleaned) throw new Error('Initialization failed; partial output may remain for manual inspection');
    throw new Error(error instanceof InitError ? error.message : 'Initialization failed; check the reviewed template and destination permissions');
  }
}
