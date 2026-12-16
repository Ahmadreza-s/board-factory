import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

function execute(script: string, preview = true) {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '--eval', script],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 20000,
      env: {
        ...process.env,
        NEXT_PUBLIC_LAB_PREVIEW: preview ? '1' : '',
        NEXT_PUBLIC_BASE_PATH: '/board-factory-preview',
      },
    },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
}

test('read-only preview permits ordinary alias GETs while rejecting writes, provider searches and native ZIP requests before fetch', () => {
  execute(`
    import assert from 'node:assert/strict';
    const calls=[];
    globalThis.fetch=async(url,options)=>{calls.push({url,options});return Response.json([]);};
    const api=await import('./src/lab/api.ts');
    assert.equal(api.isReadOnlyPreview,true);
    assert.equal(api.apiUrl('/projects'),'/board-factory-preview/api/lab/projects');
    for(const action of [()=>api.createProject('blocked',{prompt:'STM32',answers:{},documents:[]}),()=>api.assessProject('p1'),()=>api.planProject('p1','local'),()=>api.getSupplier('r1',1),()=>api.getLibraryCandidates('STM32','symbol'),()=>api.downloadRole({}),()=>api.artifactBlob('r1',{})])
      await assert.rejects(action,error=>error.status===405);
    assert.equal(calls.length,0);
    assert.deepEqual(await api.listProjects(),[]);
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,'/board-factory-preview/api/lab/projects');
  `);
});

test('local application retains its existing mutation path when preview mode is unset', () => {
  execute(
    `
    import assert from 'node:assert/strict';
    let method;
    globalThis.fetch=async(url,options)=>{method=options.method;return Response.json({});};
    const api=await import('./src/lab/api.ts');
    assert.equal(api.isReadOnlyPreview,false);
    await assert.rejects(api.createProject('local',{prompt:'STM32',answers:{},documents:[]}),/invalid Project response/);
    assert.equal(method,'POST');
  `,
    false,
  );
});

test('preview sign-out sends no credentials and awaits worker key-clear acknowledgement before returning to its protected base', () => {
  execute(`
    import assert from 'node:assert/strict';
    let location=null;
    let acknowledged=false;
    const container=new EventTarget();
    const worker={postMessage(message){
      assert.equal(message.type,'protected-pages:logout');
      assert.deepEqual(Object.keys(message).sort(),['request_id','type']);
      assert.equal(location,null);
      setTimeout(()=>{
        acknowledged=true;
        const event=new Event('message');
        Object.defineProperties(event,{data:{value:{type:'protected-pages:logged-out',request_id:message.request_id}},source:{value:worker}});
        container.dispatchEvent(event);
      },5);
    }};
    container.controller=worker;
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{serviceWorker:container}});
    globalThis.window={location:{replace(value){assert.equal(acknowledged,true);location=value;}}};
    const api=await import('./src/lab/api.ts');
    await api.signOutPreview();
    assert.equal(location,'/board-factory-preview/');
  `);
});
