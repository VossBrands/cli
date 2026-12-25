import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,readFile,readdir,rm,symlink,link,lstat,realpath } from 'node:fs/promises';
import { join,dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { initProject,TEMPLATE_FILES } from '../src/init.mjs';

async function fixture(t){
  const root=await mkdtemp(join(await realpath(tmpdir()),'voss-init-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const template=join(root,'template'),dest=join(root,'new-site');
  await mkdir(template);
  for(const name of TEMPLATE_FILES){
    const path=join(template,...name.split('/'));
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,name==='package.json'?JSON.stringify({name:'@vossbrands/launch-kit',version:'0.1.0'}):name==='site.config.json'?JSON.stringify({name:'Private config',indexable:true,secret:'DO NOT COPY'}):'synthetic '+name);
  }
  return {root,template,dest};
}
const missing=async path=>assert.rejects(()=>lstat(path),{code:'ENOENT'});
async function paths(root,prefix=''){
  const found=[];
  for(const x of await readdir(root,{withFileTypes:true})) {
    const p=prefix+x.name;
    if(x.isDirectory()) found.push(...await paths(join(root,x.name),p+'/'));
    else found.push(p);
  }
  return found.sort();
}
async function optionalSymlink(t,target,path,type){
  try { await symlink(target,path,type); return true; }
  catch(e){ if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(e.code)){t.skip('Windows symlink fixture unavailable');return false;}throw e; }
}
test('copies exactly the fixed release files and resets config; does not copy workflows or private extras',async t=>{
  const f=await fixture(t);
  await mkdir(join(f.template,'.github','workflows'),{recursive:true});
  await writeFile(join(f.template,'.github','workflows','evil.yml'),'not copied');
  for(const file of ['.env','.git','backup.zip','extra.txt']) await writeFile(join(f.template,file),'not copied');
  const result=await initProject(f);
  assert.equal(result.count,18);
  assert.deepEqual(await paths(f.dest),[...TEMPLATE_FILES].sort());
  const config=JSON.parse(await readFile(join(f.dest,'site.config.json'),'utf8'));
  assert.equal(config.name,'My SaaS');assert.equal(config.indexable,false);assert.equal(config.siteUrl,'https://example.test');
  assert.equal(Object.hasOwn(config,'secret'),false);
  assert.equal(await readFile(join(f.dest,'src','render.mjs'),'utf8'),'synthetic src/render.mjs');
  assert.equal(JSON.parse(await readFile(join(f.template,'site.config.json'),'utf8')).indexable,true);
});
test('reject existing destinations, root, and source overlap',async t=>{
  const f=await fixture(t);await mkdir(f.dest);
  await assert.rejects(()=>initProject(f),/Destination must not exist/);
  assert.deepEqual(await readdir(f.dest),[]);
  for(const dest of [f.template,join(f.template,'inner'),f.root,dirname(f.root)]) await assert.rejects(()=>initProject({...f,dest}),/separate/);
});
test('reject ambiguous local paths before writing',async t=>{
  const f=await fixture(t);
  for(const dest of ['\\\\server\\share','//server/share','\\\\?\\C:\\temp','C:relative','site:stream','bad\u0000path']) await assert.rejects(()=>initProject({...f,dest}),/path/i);
  await missing(f.dest);
});
test('missing file or wrong package marker fails before any destination writes',async t=>{
  const f=await fixture(t);
  await writeFile(join(f.template,'package.json'),'{"name":"wrong","version":"0.1.0"}');
  await assert.rejects(()=>initProject(f),/Template must be/);await missing(f.dest);
  await writeFile(join(f.template,'package.json'),'{"name":"@vossbrands/launch-kit","version":"0.1.0"}');
  await rm(join(f.template,'README.md'));
  await assert.rejects(()=>initProject(f),/regular files/);await missing(f.dest);
});
test('reject hardlinked leaves and preserve source',async t=>{
  const f=await fixture(t), other=join(f.root,'other');
  await writeFile(other,'keep');
  await rm(join(f.template,'README.md'));await link(other,join(f.template,'README.md'));
  await assert.rejects(()=>initProject(f),/single-link/);await missing(f.dest);
  assert.equal(await readFile(other,'utf8'),'keep');
});
test('reject symlink source file',async t=>{
  const f=await fixture(t), other=join(f.root,'other');
  await writeFile(other,'keep');const path=join(f.template,'README.md');await rm(path);
  if(!await optionalSymlink(t,other,path,'file')) return;
  await assert.rejects(()=>initProject(f),/single-link/);await missing(f.dest);
});
test('reject symlinked source ancestor',async t=>{
  const f=await fixture(t), alias=join(f.root,'source-link');
  if(!await optionalSymlink(t,f.template,alias,'dir')) return;
  await assert.rejects(()=>initProject({...f,template:alias}),/real directories/);await missing(f.dest);
});
test('reject symlinked destination parent',async t=>{
  const f=await fixture(t), real=join(f.root,'real'), alias=join(f.root,'dest-link');await mkdir(real);
  if(!await optionalSymlink(t,real,alias,'dir')) return;
  await assert.rejects(()=>initProject({...f,dest:join(alias,'new')}),/real directories/);
  assert.deepEqual(await readdir(real),[]);
});
test('bound each file and total bytes before writing; reject malformed UTF-8',async t=>{
  const f=await fixture(t), file=join(f.template,'README.md');
  await writeFile(file,Buffer.alloc(256*1024+1,32));await assert.rejects(()=>initProject(f),/byte limit/);await missing(f.dest);
  await writeFile(file,Buffer.from([0xff]));await assert.rejects(()=>initProject(f),/valid UTF-8/);await missing(f.dest);
  for(const name of ['README.md','LICENSE','SECURITY.md','CONTRIBUTING.md','CODE_OF_CONDUCT.md']) await writeFile(join(f.template,name),Buffer.alloc(240*1024,32));
  await assert.rejects(()=>initProject(f),/byte limit/);await missing(f.dest);
});
