import {afterEach, beforeEach, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {imageCreationFixture} from './fixtures/imageCreation';
let directory:string, fixture:Awaited<ReturnType<typeof imageCreationFixture>>;
beforeEach(async()=>{ directory=mkdtempSync(join(tmpdir(),'h3-text-prompt-')); fixture=await imageCreationFixture(directory); });
afterEach(async()=>{ await fixture.close(); if(dirname(directory)!==resolve(tmpdir())) throw Error('Unexpected directory'); rmSync(directory,{recursive:true,force:true}); });
async function api(body:unknown) { const response=await fetch(fixture.runtime.url+'/api/text-prompt/supplement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,...await response.json().catch(()=>({}))}; }
test('supplements the node prompt with the selected model without creating media',async()=>{
 const result=await api({prompt:'两个人在海边散步',textModelId:'text-b'});
 expect(result.status).toBe(200);expect(result.data.prompt).toContain('两个人在海边散步');
 expect(result.data.modelId).toBe('text-b'); expect(fixture.textRequests).toHaveLength(1);
 expect(fixture.textRequests[0].model).toBe('text-b');
 expect(fixture.textRequests[0].messages[0].content).toContain('补充');
 expect(fixture.imageRequests).toHaveLength(0);expect(fixture.videoRequests).toHaveLength(0);
});
test('rejects empty prompt, incompatible model and malformed output without changing media',async()=>{
 expect((await api({prompt:' ',textModelId:'text-b'})).status).toBe(400);
 expect((await api({prompt:'海边',textModelId:'storyboard-only'})).status).toBe(400);
 fixture.controls.badText=true;
 expect((await api({prompt:'海边',textModelId:'text-b'})).status).toBe(502);
 fixture.controls.badText=false;
 expect((await api({prompt:'海边',textModelId:'text-b'})).status).toBe(200);
});
