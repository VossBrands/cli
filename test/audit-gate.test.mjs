import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from '../src/cli.mjs';
import { auditProject } from '../src/workflow.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const severities = ['high','medium','low','info'];
const findings = [
  { id:'synthetic-medium', category:'fixture', status:'fail', severity:'medium', message:'Fixture.', evidence:'Fixture.', recommendation:'Review.' },
  { id:'synthetic-low', category:'fixture', status:'fail', severity:'low', message:'Fixture.', evidence:'Fixture.', recommendation:'Review.' },
  { id:'synthetic-unknown', category:'fixture', status:'unverified', severity:'high', message:'Fixture.', evidence:'Fixture.', recommendation:'Review.' },
  { id:'synthetic-pass', category:'fixture', status:'pass', severity:'high', message:'Fixture.', evidence:'Fixture.', recommendation:'Review.' },
  { id:'synthetic-na', category:'fixture', status:'not_applicable', severity:'high', message:'Fixture.', evidence:'Fixture.', recommendation:'Review.' },
];
const report = { schemaVersion:1, mode:'file', httpStatus:null,
  summary:{total:5,pass:1,fail:2,not_applicable:1,unverified:1}, findings, limitations:['Synthetic only.'] };
const json = JSON.stringify(report,null,2)+'\n';
const markdown = [
  '# Voss Site Audit', '', 'Static evidence report · schema version 1', '',
  '- Mode: file', '- Observed HTTP status: not available', '', '## Summary','',
  '- Total findings: 5', '- Passed observations: 1', '- Failed observations: 2', '- Not applicable: 1', '- Unverified: 1', '', '## Findings','',
  ...findings.flatMap(f=>[`### ${f.id}`, '', `- Category: ${f.category}`, `- Status: ${f.status}`, `- Severity: ${f.severity}`,
    `- Observation: ${f.message}`, `- Evidence: ${f.evidence}`, `- Recommendation: ${f.recommendation}`, '']),
  '## Limitations','','- Synthetic only.',''
].join('\n');

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'voss-cli-gate-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const project = join(root,'project & literal'), auditor = join(root,'auditor & literal');
  await mkdir(join(project,'dist'),{recursive:true});
  await mkdir(join(auditor,'src'),{recursive:true});
  await writeFile(join(project,'package.json'),JSON.stringify({name:'@vossbrands/launch-kit',type:'module'}));
  await writeFile(join(project,'dist','index.html'),'<title>Fixture</title>');
  await writeFile(join(auditor,'package.json'),JSON.stringify({name:'@vossbrands/site-audit',type:'module'}));
  const script = join(auditor,'src','cli.mjs');
  return { project, auditor, script };
}
function run(f,args=[]) {
  const result = spawnSync(process.execPath,[cli,'audit','--project',f.project,'--auditor',f.auditor,'--trust-local-code',...args],
    {encoding:'utf8',timeout:10000,maxBuffer:128*1024});
  assert.ifError(result.error);assert.equal(result.signal,null);return result;
}
function checkOutcome(result,code,output) {
  assert.equal(result.status,code,result.stderr);assert.equal(result.stdout,output);assert.equal(result.stderr,'');
}
function fixedChild(output, code) {
  return `process.stdout.write(${JSON.stringify(output)});process.stderr.write('SYNTHETIC-PRIVATE-CHILD');process.exitCode=${code};`;
}

test('severity gate options are explicit, strict and audit-only',()=>{
  const args=['audit','--project','local project','--auditor','local audit','--trust-local-code'];
  for(const failOn of severities) assert.equal(parseArgs([...args,'--format','json','--fail-on',failOn]).failOn,failOn);
  assert.equal(Object.hasOwn(parseArgs(args),'failOn'),false);
  for(const bad of [[...args,'--fail-on'], [...args,'--fail-on','HIGH'], [...args,'--fail-on','critical'],
    [...args,'--fail-on','low','--fail-on','high'], ['check','--project','x','--trust-local-code','--fail-on','high'],
    ['audit','--project','x','--auditor','y','--fail-on','medium']]) assert.throws(()=>parseArgs(bad));
});

test('actual CLI forwards fixed local arguments and preserves exact reports for all thresholds and formats',async t=>{
  const f=await fixture(t);
  await writeFile(f.script,`
    import {writeFileSync,readFileSync} from 'node:fs';
    const args=process.argv.slice(2);
    if(args[0]!=='--file'||args[2]!=='--format'||!['json','markdown'].includes(args[3])||readFileSync(args[1],'utf8')!=='<title>Fixture</title>') process.exit(7);
    if(args.length!==4&&(args.length!==6||args[4]!=='--fail-on'||!${JSON.stringify(severities)}.includes(args[5]))) process.exit(7);
    writeFileSync('argv.json',JSON.stringify(args));
    process.stdout.write(args[3]==='json'?${JSON.stringify(json)}:${JSON.stringify(markdown)});
    process.exitCode=args.length===6&&args[5]!=='high'?1:0;
  `);
  for(const [format,output] of [['json',json],['markdown',markdown]]) {
    checkOutcome(run(f,['--format',format]),0,output);
    assert.deepEqual(JSON.parse(await readFile(join(f.auditor,'argv.json'),'utf8')),['--file',join(f.project,'dist','index.html'),'--format',format]);
    for(const failOn of severities) {
      checkOutcome(run(f,['--format',format,'--fail-on',failOn]), failOn==='high'?0:1, output);
      assert.deepEqual(JSON.parse(await readFile(join(f.auditor,'argv.json'),'utf8')),['--file',join(f.project,'dist','index.html'),'--format',format,'--fail-on',failOn]);
    }
  }
});

test('gate refuses inconsistent outcomes, malformed or partial reports, and non-gate child failures',async t=>{
  const f=await fixture(t);
  for(const [format,output,code,gate] of [
    ['json',json,1,'high'], ['json',json,0,'medium'], ['json','',1,'medium'],
    ['json',json.slice(0,-8),1,'medium'], ['json',json,2,'medium'], ['json',json,7,'medium'],
    ['json',json,1,undefined], ['markdown',markdown,1,'high'], ['markdown',markdown,0,'medium'],
    ['markdown',markdown.replace('- Failed observations: 2','- Failed observations: 1'),1,'medium'],
    ['markdown',markdown.replace('- Recommendation: Review.\n',''),1,'medium'],
    ['markdown','# Voss Site Audit\n\n## Summary\n\n## Findings\n\n## Limitations\n',1,'medium'],
    ['markdown',markdown,2,'medium'], ['markdown',markdown,1,undefined],
  ]) {
    await writeFile(f.script,fixedChild(output,code));
    const result=run(f,['--format',format,...(gate===undefined?[]:['--fail-on',gate])]);
    assert.equal(result.status,1,result.stderr);
    assert.equal(result.stdout,'');
    assert.match(result.stderr,/Audit failed/);
    assert.doesNotMatch(result.stderr,/SYNTHETIC-PRIVATE-CHILD/);
  }
});

test('gate retains explicit trust and combined output bounds',async t=>{
  const f=await fixture(t);
  assert.equal((await auditProject({...f,trust:false,failOn:'medium'})).code,2);
  assert.equal((await auditProject({...f,trust:true,failOn:'critical'})).code,2);
  await writeFile(f.script,fixedChild(json,1));
  let result=await auditProject({...f,trust:true,format:'json',failOn:'medium'},{outputBytes:128});
  assert.equal(result.code,1);assert.equal(result.stdout,'');assert.match(result.stderr,/output limit/);
  await writeFile(f.script,'setInterval(()=>{},1000);');
  result=await auditProject({...f,trust:true,format:'json',failOn:'medium'},{timeoutMs:200});
  assert.equal(result.code,1);assert.equal(result.stdout,'');assert.match(result.stderr,/time limit/);
});

test('signal termination cannot be interpreted as a completed gate report', {skip:process.platform==='win32'?'POSIX signal fixture only':false}, async t=>{
  const f=await fixture(t);
  await writeFile(f.script,`process.stdout.write(${JSON.stringify(json)});process.kill(process.pid,'SIGTERM');`);
  const result=await auditProject({...f,trust:true,format:'json',failOn:'medium'});
  assert.equal(result.code,1);assert.equal(result.stdout,'');assert.match(result.stderr,/child exited unsuccessfully/);
});


test('gated Markdown rejects blank fields or noncanonical identifiers and accepts renderer-escaped underscores', async t=>{
  const f=await fixture(t);
  for(const [from,to] of [
    ['### synthetic-medium','###   '],
    ['- Category: fixture','- Category:   '],
    ['- Observation: Fixture.','- Observation:   '],
    ['- Evidence: Fixture.','- Evidence:   '],
    ['- Recommendation: Review.','- Recommendation:   '],
    ['### synthetic-medium','### raw_underscore'],
    ['- Category: fixture','- Category: raw_underscore'],
    ['### synthetic-medium','### bad/identifier'],
    ['- Category: fixture','- Category: bad/identifier'],
    ['### synthetic-medium','### '+ 'x'.repeat(65)],
  ]) {
    await writeFile(f.script,fixedChild(markdown.replace(from,to),1));
    const result=run(f,['--format','markdown','--fail-on','medium']);
    assert.equal(result.status,1);assert.equal(result.stdout,'');assert.match(result.stderr,/Audit failed/);
  }
  const escaped=markdown.replace('### synthetic-medium','### synthetic\\_medium')
    .replace('- Category: fixture','- Category: test\\_category');
  await writeFile(f.script,fixedChild(escaped,1));
  checkOutcome(run(f,['--format','markdown','--fail-on','medium']),1,escaped);
});
