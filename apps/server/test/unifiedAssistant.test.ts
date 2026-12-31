import {fixtureCanvasCommand} from './fixtures/canvasCommand';
import { fixtureAgentControl } from './fixtures/agentControl';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { attachmentFixture } from './fixtures/creationAttachments';
import { fixturePng } from './fixtures/imageCreation';
import { defaultAgentSettings, type AgentState } from '@h3-video/shared/agentProject';
import { startServer } from '../src/runtime';

let directory:string,fixture:Awaited<ReturnType<typeof attachmentFixture>>;
beforeEach(async()=>{directory=mkdtempSync(join(tmpdir(),'h3-unified-'));fixture=await attachmentFixture(directory);fixture.store.saveDefaults({text:'vision',image:'gpt-image',video:'cloud-video'});});
afterEach(async()=>{await fixture.close();if(dirname(directory)!==resolve(tmpdir()))throw Error('Invalid test directory');rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
async function api(path:string,body?:unknown,method=body?'POST':'GET'){body=await fixtureCanvasCommand(fixture.runtime.url,path,body,method);if(method==='POST'&&/\/agent\/(stop|resume)$/.test(path)){const prepared=await fixtureAgentControl(fixture.runtime.url,path,body);path=prepared.path;body=prepared.body;}const response=await fetch(fixture.runtime.url+path,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:response.status,...await response.json()};}
const path=(id:string,action='')=>`/api/projects/${id}/agent${action}`;
function plan(){return {title:'商品短片',script:'保留原始资料，增加一个产品特写',characters:'',setting:'桌面',style:'写实',assets:[],shots:[{id:'planned-shot',title:'商品特写',script:'商品在桌面上',prompt:'柔和光线下的商品特写',duration:5,camera:'缓慢推进',narration:'',subtitle:'',assetIds:[],referenceIds:[],locked:false}],output:{width:1280,height:720,fps:24}};}
async function ordinary(){
  const result=await api('/api/canvas-projects',{requestId:crypto.randomUUID(),name:'普通项目',directory});expect(result.status).toBe(201);
  const project=result.data,canvasId=project.firstCanvas.id;
  const graph={toonflowCanvas:true,version:2,nodes:[
    {id:'group',type:'canvasGroup',position:{x:31,y:48},data:{label:'手工分组',width:1100,height:700}},
    {id:'script',type:'storyboardShot',parentNode:'group',position:{x:42,y:51},data:{shotId:'original-shot',label:'原镜头',text:'原脚本',script:'原脚本',targetDuration:5}},
    {id:'video',type:'videoGeneration',parentNode:'group',position:{x:420,y:51},data:{shotId:'original-shot',label:'原视频',script:'原脚本',videoPrompt:'原提示词',prompt:'原提示词',targetDuration:5,storyBible:{premise:'故事',characters:'白衣人物',setting:'原环境',visualRules:'写实'},startState:'原开始状态',endState:'原结束状态',screenText:'站牌',overlayText:'后期标题',audioCue:'脚步声',url:'/saved-output.mp4',videoVersions:[{id:'kept',url:'/saved-output.mp4'}]}},
    {id:'note',type:'text',position:{x:1200,y:0},data:{label:'手写笔记',text:'不要改动这段手写资料'}},
  ],edges:[{id:'link',source:'script',target:'video',sourceHandle:'text',targetHandle:'prompt'}],viewport:{x:111,y:222,zoom:.8},meta:{name:'原画布',storyboard:{storyBible:{premise:'当前故事',characters:'当前正式人物',setting:'当前正式场景',visualRules:'写实'}}}};
  expect((await api('/api/canvases/'+canvasId,graph,'PUT')).status).toBe(200);
  const row=fixture.runtime.database.query('SELECT file FROM canvases WHERE id=?').get(canvasId) as {file:string};
  return {project,canvasId,file:row.file,graph:(await api('/api/canvases/'+canvasId)).data};
}
async function init(projectId:string,canvasId:string){const result=await api(path(projectId,'/initialize'),{canvasId});expect(result.status).toBe(200);return result.data as AgentState;}
async function settled(projectId:string){for(let i=0;i<600;i++){const state=(await api(path(projectId))).data as AgentState;if(state.run&&['done','failed','paused'].includes(state.run.status))return state;await Bun.sleep(20);}throw Error('Assistant did not settle');}
async function send(projectId:string,canvasId:string,state:AgentState,extra:Record<string,unknown>={}){const body={requestId:crypto.randomUUID(),revision:state.revision,canvasId,conversationId:'default',message:'请先提出修改方案',settings:defaultAgentSettings(),...extra};const result=await api(path(projectId,'/messages'),body);expect(result.status,JSON.stringify(result)).toBe(200);return {body,state:await settled(projectId)};}
function canvasTool(patches:any[]){fixture.controls.agentTurn=(body,input)=>{
  const round=body.messages.filter((message:any)=>message.role==='assistant').length;
  if(round===2)return {choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id:'canvas-change',type:'function',function:{name:'canvas_propose',arguments:JSON.stringify({operationId:'change',revision:input.revision,summary:'优化当前镜头',patches})}}]}}]};
  if(round>2)return {choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({reply:'范围受限，保留原内容',goal:'plan',artifacts:null})}}]};
  return null;
};}

test('ordinary initialization and continuous discussion preserve the exact canvas without requiring a model',async()=>{
  const f=await ordinary(),before=readFileSync(f.file,'utf8');
  fixture.store.saveDefaults({text:''});for(const model of fixture.store.models('text'))fixture.store.addModel(model.providerId,{...model,enabled:false},model.id);
  const state=await init(f.project.id,f.canvasId);expect(state.conversation?.id).toBe('default');expect(state.settings.executionMode).toBe('plan');expect(state.modelError).toBeTruthy();
  await init(f.project.id,f.canvasId);expect(readFileSync(f.file,'utf8')).toBe(before);expect(fixture.textRequests).toHaveLength(0);
  const vision=fixture.store.models('text').find(model=>model.id==='vision')!;fixture.store.addModel(vision.providerId,{...vision,enabled:true},vision.id);fixture.store.saveDefaults({text:'vision'});
  fixture.controls.rewrite={reply:'可以先讨论故事和画面',goal:'plan',artifacts:null};
  let turn=await send(f.project.id,f.canvasId,state);expect(turn.state.run?.status,turn.state.run?.error).toBe('done');
  turn=await send(f.project.id,f.canvasId,turn.state,{message:'继续讨论，保留画布'});
  expect(turn.state.messages.filter(message=>message.role==='user')).toHaveLength(2);expect(readFileSync(f.file,'utf8')).toBe(before);
  const content=fixture.textRequests.at(-1).messages.find((m:any)=>m.role==='user').content;const context=JSON.parse(typeof content==='string'?content:content[0].text);
  expect(context.canvasContext.nodes.map((node:any)=>node.id)).toEqual(f.graph.nodes.map((node:any)=>node.id));expect(context.history.some((message:any)=>message.text==='可以先讨论故事和画面')).toBe(true);
  expect(context.canvasContext.nodes.find((node:any)=>node.id==='video').data).toMatchObject({storyBible:{characters:'当前正式人物'},screenText:'站牌',overlayText:'后期标题',audioCue:'脚步声'});
  await fixture.runtime.close();fixture.runtime=await startServer({dataDirectory:directory});
  expect((await api(path(f.project.id))).data.messages).toHaveLength(4);expect(readFileSync(f.file,'utf8')).toBe(before);
});

test('plan mode stages a real proposal, replays requests and applies without generating or replacing original nodes',async()=>{
  const f=await ordinary(),before=readFileSync(f.file,'utf8'),state=await init(f.project.id,f.canvasId);fixture.controls.rewrite={reply:'准备制作',goal:'images',artifacts:plan()};
  const turn=await send(f.project.id,f.canvasId,state,{settings:{}});expect(turn.state.run?.status,turn.state.run?.error).toBe('done');expect(turn.state.run?.executionMode).toBe('plan');expect(turn.state.artifacts.shots).toHaveLength(0);
  const proposal=turn.state.proposals![0]!;expect(proposal.status).toBe('pending');expect(readFileSync(f.file,'utf8')).toBe(before);expect(fixture.imageRequests).toHaveLength(0);
  expect((await api(path(f.project.id,'/messages'),{...turn.body,revision:999})).status).toBe(200);expect((await api(path(f.project.id))).data.proposals).toHaveLength(1);
  const apply={requestId:crypto.randomUUID(),revision:turn.state.revision,canvasId:f.canvasId,proposalId:proposal.id,action:'apply'};
  const result=await api(path(f.project.id,'/proposals'),apply);expect(result.status,JSON.stringify(result)).toBe(200);
  const graph=(await api('/api/canvases/'+f.canvasId)).data;for(const node of f.graph.nodes)expect(graph.nodes.find((item:any)=>item.id===node.id)).toEqual(node);
  expect(graph.edges).toContainEqual(f.graph.edges[0]);expect(graph.viewport).toEqual(f.graph.viewport);expect(graph.meta.agentProject).toBeFalsy();expect(fixture.imageRequests).toHaveLength(0);
  expect((await api(path(f.project.id,'/proposals'),apply)).status).toBe(200);expect((await api(path(f.project.id))).data.proposals[0].status).toBe('applied');
  expect(existsSync(join(f.project.directory,'.agent','proposal-backups',proposal.id+'.json'))).toBe(true);
});

test('single-shot changes use the same text model and only apply reviewed fields after confirmation',async()=>{
  const f=await ordinary(),before=readFileSync(f.file,'utf8'),state=await init(f.project.id,f.canvasId);
  canvasTool([{nodeId:'video',changes:{script:'轻轻回头',prompt:'保持白衣与原环境，缓慢回头',camera:'近景'}}]);
  const turn=await send(f.project.id,f.canvasId,state,{scopeShotId:'original-shot'});expect(turn.state.run?.status,turn.state.run?.error).toBe('done');
  const proposal=turn.state.proposals![0]!;expect(proposal.kind).toBe('canvas');expect(readFileSync(f.file,'utf8')).toBe(before);
  const graph=JSON.parse(before);graph.nodes[1].position={x:222,y:333};await api('/api/canvases/'+f.canvasId,graph,'PUT');
  const applied=await api(path(f.project.id,'/proposals'),{requestId:crypto.randomUUID(),revision:turn.state.revision,canvasId:f.canvasId,proposalId:proposal.id});expect(applied.status,JSON.stringify(applied)).toBe(200);
  const after=(await api('/api/canvases/'+f.canvasId)).data,video=after.nodes.find((node:any)=>node.id==='video'),script=after.nodes.find((node:any)=>node.id==='script');
  expect(script.data.text).toBe('轻轻回头');expect(script.position).toEqual({x:222,y:333});expect(video.data.videoPrompt).toContain('保持白衣');expect(video.data.startState).toBe('原开始状态');expect(video.data.targetDuration).toBe(5);expect(video.data.url).toBe('/saved-output.mp4');expect(video.data.videoVersions).toHaveLength(1);
  expect(video.data.effectiveVideoPrompt).toContain('人物统一设定：当前正式人物');expect(video.data.effectiveVideoPrompt).toContain('脚步声');expect(video.data.effectiveVideoPrompt).toContain('后期标题');
  expect(after.nodes.find((node:any)=>node.id==='note')).toEqual(f.graph.nodes.find((node:any)=>node.id==='note'));expect(after.edges).toEqual(f.graph.edges);
  expect(fixture.textRequests[0].model).toBe('gpt-4o');expect(fixture.imageRequests).toHaveLength(0);expect(fixture.videoRequests).toHaveLength(0);
});

test('out-of-scope patches and stale proposals cannot write the canvas',async()=>{
  const f=await ordinary(),state=await init(f.project.id,f.canvasId);canvasTool([{nodeId:'note',changes:{text:'不能写入'}}]);
  let turn=await send(f.project.id,f.canvasId,state,{scopeShotId:'original-shot'});expect(turn.state.proposals||[]).toHaveLength(0);expect(turn.state.runtime?.events.some(event=>event.errorCode==='AGENT_SCOPE_VIOLATION')).toBe(true);
  canvasTool([{nodeId:'video',changes:{script:'待应用脚本'}}]);turn=await send(f.project.id,f.canvasId,turn.state,{scopeShotId:'original-shot'});
  const graph=(await api('/api/canvases/'+f.canvasId)).data;graph.nodes.find((node:any)=>node.id==='video').data.script='用户已经修改';await api('/api/canvases/'+f.canvasId,graph,'PUT');
  const response=await api(path(f.project.id,'/proposals'),{requestId:crypto.randomUUID(),revision:turn.state.revision,canvasId:f.canvasId,proposalId:turn.state.proposals![0]!.id});expect(response.status).toBe(409);expect(response.errorCode).toBe('AGENT_PROPOSAL_STALE');
  expect((await api('/api/canvases/'+f.canvasId)).data.nodes.find((node:any)=>node.id==='video').data.script).toBe('用户已经修改');
});

test('viewing another canvas does not move a running request; each later turn binds its own canvas',async()=>{
  const f=await ordinary(),second=(await api(`/api/projects/${f.project.id}/canvases`,{name:'第二画布'})).data,state=await init(f.project.id,f.canvasId);
  fixture.controls.textDelay=120;fixture.controls.rewrite={reply:'只讨论当前画布',goal:'plan',artifacts:null};
  const body={requestId:crypto.randomUUID(),revision:state.revision,canvasId:f.canvasId,settings:defaultAgentSettings(),message:'分析第一张画布'};
  expect((await api(path(f.project.id,'/messages'),body)).status).toBe(200);
  const viewed=await init(f.project.id,second.id);expect(viewed.canvasId).toBe(second.id);expect(viewed.activeRun?.canvasId).toBe(f.canvasId);
  expect((await api(path(f.project.id,'/messages'),{...body,requestId:crypto.randomUUID(),canvasId:second.id})).status).toBe(409);
  const first=await settled(f.project.id);expect(first.run?.canvasId).toBe(f.canvasId);fixture.controls.textDelay=0;
  const later=await send(f.project.id,second.id,first,{message:'分析第二张画布'});expect(later.state.run?.canvasId).toBe(second.id);expect(later.state.messages.filter(message=>message.role==='user').map(message=>message.canvasId)).toEqual([f.canvasId,second.id]);
  expect((await api(path(f.project.id,'?canvasId='+f.canvasId))).data.run.canvasId).toBe(f.canvasId);
});

test('staged creation stops at a proposal, and only apply-and-start submits media',async()=>{
  const f=await ordinary(),state=await init(f.project.id,f.canvasId);fixture.controls.rewrite={reply:'分阶段制作',goal:'images',artifacts:plan()};
  const turn=await send(f.project.id,f.canvasId,state,{settings:{...defaultAgentSettings(),executionMode:'staged'}});expect(fixture.imageRequests).toHaveLength(0);expect(turn.state.artifacts.shots).toHaveLength(0);
  const response=await api(path(f.project.id,'/proposals'),{requestId:crypto.randomUUID(),revision:turn.state.revision,canvasId:f.canvasId,proposalId:turn.state.proposals![0]!.id,action:'staged'});expect(response.status,JSON.stringify(response)).toBe(200);
  let result=await settled(f.project.id);if(result.run?.status==='paused'){await api(path(f.project.id,'/resume'),{revision:result.revision,canvasId:f.canvasId});result=await settled(f.project.id);}
  expect(result.run?.status,result.run?.error).toBe('done');expect(fixture.imageRequests).toHaveLength(1);expect(fixture.videoRequests).toHaveLength(0);
});

test('an initialized ordinary canvas can be deleted without breaking the project conversation',async()=>{
  const f=await ordinary(),state=await init(f.project.id,f.canvasId);
  const second=(await api(`/api/projects/${f.project.id}/canvases`,{name:'保留画布'})).data;
  expect((await api('/api/canvases/'+f.canvasId,undefined,'DELETE')).status).toBe(200);
  const restored=await init(f.project.id,second.id);expect(restored.conversation).toEqual(state.conversation);expect(restored.canvasId).toBe(second.id);
});

test('deleted canvas sources are excluded from new turns and become available again when restored',async()=>{
  const f=await ordinary(),state=await init(f.project.id,f.canvasId),source=state.references.find(reference=>reference.sourceNodeId==='note')!;
  const withoutNote={...f.graph,nodes:f.graph.nodes.filter((node:any)=>node.id!=='note')};
  await api('/api/canvases/'+f.canvasId,withoutNote,'PUT');
  const rejected=await api(path(f.project.id,'/messages'),{requestId:crypto.randomUUID(),revision:state.revision,canvasId:f.canvasId,message:'读取这份资料',referenceIds:[source.id]});
  expect(rejected.errorCode).toBe('REFERENCE_MISSING');
  fixture.controls.rewrite={reply:'已读取当前画布',goal:'plan',artifacts:null};
  const turn=await send(f.project.id,f.canvasId,state);
  expect(turn.state.references.find(reference=>reference.id===source.id)?.sourceMissing).toBe(true);
  const content=fixture.textRequests.at(-1).messages.find((message:any)=>message.role==='user').content;
  const context=JSON.parse(typeof content==='string'?content:content[0].text);
  expect(context.referenceText.some((reference:any)=>reference.id===source.id)).toBe(false);
  await api('/api/canvases/'+f.canvasId,f.graph,'PUT');
  const restored=await send(f.project.id,f.canvasId,turn.state,{referenceIds:[source.id]});
  expect(restored.state.references.find(reference=>reference.id===source.id)?.removedAt).toBeUndefined();
});

test('legacy managed state upgrades once with a backup, preserved results, and a default conversation',async()=>{
  fixture.controls.rewrite={reply:'旧工程',goal:'plan',artifacts:plan()};
  const created=await api('/api/agent-projects',{requestId:crypto.randomUUID(),name:'旧工程',directory,prompt:'规划',attachmentIds:[],settings:{...defaultAgentSettings(),executionMode:'auto'}});let state=await settled(created.data.id);
  const original=structuredClone(state.artifacts),canvas=(await api('/api/canvases/'+state.canvasId)).data;
  for(const key of ['assistantVersion','conversation','canvasMode','canvasPublished','workspaces','proposals'])(state as any)[key]=undefined;
  delete state.settings.executionMode;delete state.run!.executionMode;delete state.run!.settings;
  fixture.runtime.database.query('UPDATE agent_projects SET data=? WHERE projectId=?').run(JSON.stringify(state),state.projectId);
  writeFileSync(join(created.data.directory,'.agent','state.json'),JSON.stringify(state));
  state=(await api(path(state.projectId))).data;expect(state.assistantVersion).toBe(1);expect(state.artifacts).toEqual(original);expect(state.settings.executionMode).toBe('plan');expect(state.run?.executionMode).toBe('auto');
  expect(existsSync(join(created.data.directory,'.agent','migration-backups','before-unified-assistant.json'))).toBe(true);
  expect((await api('/api/canvases/'+state.canvasId)).data.nodes).toEqual(canvas.nodes);
  expect((await api('/api/agent/chat',{canvasId:state.canvasId,message:'旧入口'})).status).toBe(410);
});

test('B round conversations isolate history, support idempotent creation and keep the active run ownership',async()=>{
  const f=await ordinary(),state=await init(f.project.id,f.canvasId);
  fixture.controls.rewrite={reply:'默认会话内容',goal:'plan',artifacts:null};
  const first=await send(f.project.id,f.canvasId,state,{message:'默认会话消息'});
  const created=await api(path(f.project.id,'/conversations'),{requestId:crypto.randomUUID(),title:'第二轮对话'});
  expect(created.status).toBe(200);expect(created.data.title).toBe('第二轮对话');
  const replay=await api(path(f.project.id,'/conversations'),{requestId:created.data.id,title:'被忽略'});
  expect(replay.data.id).toBe(created.data.id);expect(replay.data.title).toBe('第二轮对话');
  fixture.controls.rewrite={reply:'第二会话内容',goal:'plan',artifacts:null};
  const secondState=(await api(path(f.project.id,'?canvasId='+f.canvasId+'&conversationId='+created.data.id))).data as AgentState;
  await send(f.project.id,f.canvasId,secondState,{conversationId:created.data.id,message:'第二会话消息'});
  const firstHistory=(await api(path(f.project.id,'?conversationId=default'))).data as AgentState;
  const secondHistory=(await api(path(f.project.id,'?conversationId='+created.data.id))).data as AgentState;
  expect(firstHistory.messages.every(message=>message.conversationId==='default')).toBe(true);
  expect(secondHistory.messages.every(message=>message.conversationId===created.data.id)).toBe(true);
  expect(firstHistory.messages.some(message=>message.text.includes('第二'))).toBe(false);
  expect(secondHistory.messages.some(message=>message.text.includes('默认'))).toBe(false);
  expect(firstHistory.runs?.every(run=>(run.conversationId||'default')==='default')).toBe(true);
  expect(secondHistory.runs?.every(run=>run.conversationId===created.data.id)).toBe(true);
  expect(secondHistory.run?.conversationId).toBe(created.data.id);
});

test('B round file references retain a source revision and reject stale sends',async()=>{
  const f=await ordinary();writeFileSync(join(f.project.directory,'brief.md'),'第一版资料');const state=await init(f.project.id,f.canvasId);
  const added=await api(path(f.project.id,'/references/files'),{path:'brief.md'});expect(added.status).toBe(200);expect(added.data.sourcePath).toBe('brief.md');
  const current=(await api(path(f.project.id))).data as AgentState,ref=current.references.find(item=>item.id===added.data.id)!;
  expect(ref.sourceRevision).toBe(createHash('sha256').update('第一版资料').digest('hex'));
  writeFileSync(join(f.project.directory,'brief.md'),'第二版资料');
  const rejected=await api(path(f.project.id,'/messages'),{requestId:crypto.randomUUID(),revision:current.revision,canvasId:f.canvasId,message:'使用资料',referenceIds:[ref.id],referenceVersions:{[ref.id]:ref.sourceRevision}});
  expect(rejected.status).toBe(409);expect(rejected.errorCode).toBe('REFERENCE_CHANGED');
  const refreshed=await api(path(f.project.id,'/references/'+encodeURIComponent(ref.id)+'/refresh'),{});expect(refreshed.status).toBe(200);expect(refreshed.data.sourceRevision).not.toBe(ref.sourceRevision);
});

test('B round image file reference stores a project asset snapshot with the original bytes',async()=>{
  const f=await ordinary(),bytes=fixturePng(1);writeFileSync(join(f.project.directory,'reference.png'),bytes);await init(f.project.id,f.canvasId);
  const added=await api(path(f.project.id,'/references/files'),{path:'reference.png'});expect(added.status).toBe(200);
  const response=await fetch(fixture.runtime.url+added.data.url);expect(response.status).toBe(200);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
  expect(added.data.sourceRevision).toBe(createHash('sha256').update(bytes).digest('hex'));
});

test('B round desktop UI state accepts drafts and the selected conversation without dropping legacy fields',async()=>{
  const project=crypto.randomUUID(),requestId=crypto.randomUUID();
  const draft={version:1,draftId:requestId,projectId:project,prompt:'分会话草稿',attachments:[],referenceIds:[],canvasId:'canvas-one',settings:defaultAgentSettings()};
  const value={version:1,projects:{[project]:{visible:true,width:420,conversationId:requestId,draft,drafts:{default:{...draft,draftId:crypto.randomUUID(),prompt:'默认草稿'},[requestId]:draft}}}};
  const result=await api('/api/ui-state/h3-assistant-ui-v1',{value},'PUT');
  expect(result.status).toBe(200);expect((await api('/api/ui-state')).data['h3-assistant-ui-v1']).toEqual(value);
});

test('B round moved files update unsent references and historical text stays frozen',async()=>{
  const f=await ordinary();writeFileSync(join(f.project.directory,'brief.md'),'移动前内容');let state=await init(f.project.id,f.canvasId);
  const added=await api(path(f.project.id,'/references/files'),{path:'brief.md'}),ref=added.data;
  const turn=await send(f.project.id,f.canvasId,state,{message:'阅读旧资料',referenceIds:[ref.id],referenceVersions:{[ref.id]:ref.sourceRevision}});
  expect(turn.state.messages.find(message=>message.id===turn.body.requestId)?.referenceSnapshots?.[0]?.text).toBe('移动前内容');
  const info=await api(`/api/projects/${f.project.id}/files/info?path=brief.md`);
  expect((await api(`/api/projects/${f.project.id}/files/actions`,{action:'move',path:'brief.md',target:'renamed.md',revision:info.data.revision})).status).toBe(200);
  const moved=await api(path(f.project.id,'/references/moved'),{oldPath:'brief.md',path:'renamed.md'});
  expect(moved.status).toBe(200);expect(moved.data[0].sourcePath).toBe('renamed.md');
  state=(await api(path(f.project.id))).data;
  expect(state.messages.find(message=>message.id===turn.body.requestId)?.referenceSnapshots?.[0]?.sourcePath).toBe('brief.md');
  expect(state.references.find(item=>item.id===ref.id)?.sourcePath).toBe('renamed.md');
  expect((await api(path(f.project.id,'/references/files'),{path:'renamed.md'})).data.id).toBe(ref.id);
  const restored=await api(path(f.project.id,'/references/restore'),{messageId:turn.body.requestId,referenceId:ref.id});
  expect(restored.status).toBe(200);expect(restored.data.text).toBe('移动前内容');expect(restored.data.sourcePath).toBeUndefined();
  writeFileSync(join(f.project.directory,'renamed.md'),'修改后内容');
  const sent=await api(path(f.project.id,'/messages'),{requestId:crypto.randomUUID(),revision:state.revision,canvasId:f.canvasId,message:'使用历史版',referenceIds:[restored.data.id],referenceVersions:{[restored.data.id]:restored.data.sourceRevision}});
  expect(sent.status).toBe(200);
  expect((await settled(f.project.id)).messages.filter(message=>message.role==='user').at(-1)?.referenceSnapshots?.[0]?.text).toBe('移动前内容');
});

test('B round node references reject changed and deleted sources before sending',async()=>{
  const f=await ordinary();let state=await init(f.project.id,f.canvasId);
  const added=await api(path(f.project.id,'/references/nodes'),{canvasId:f.canvasId,nodeId:'note'});
  expect(added.status).toBe(200);expect(added.data.text).toBe('不要改动这段手写资料');
  const graph=(await api('/api/canvases/'+f.canvasId)).data;
  graph.nodes.find((item:any)=>item.id==='note').data.text='内容被修改';await api('/api/canvases/'+f.canvasId,graph,'PUT');
  state=(await api(path(f.project.id))).data;
  const body={requestId:crypto.randomUUID(),revision:state.revision,canvasId:f.canvasId,message:'阅读笔记',referenceIds:[added.data.id],referenceVersions:{[added.data.id]:added.data.sourceRevision}};
  let response=await api(path(f.project.id,'/messages'),body);expect(response.status).toBe(409);expect(response.errorCode).toBe('REFERENCE_CHANGED');
  graph.nodes=graph.nodes.filter((item:any)=>item.id!=='note');await api('/api/canvases/'+f.canvasId,graph,'PUT');
  response=await api(path(f.project.id,'/messages'),{...body,requestId:crypto.randomUUID()});expect(response.status).toBe(409);expect(response.errorCode).toBe('REFERENCE_MISSING');
});

test('B round image node references copy the readable source into a project snapshot',async()=>{
  const f=await ordinary(),bytes=fixturePng(2);writeFileSync(join(f.project.directory,'source.png'),bytes);
  const graph=(await api('/api/canvases/'+f.canvasId)).data;
  graph.nodes.push({id:'source-image',type:'image',position:{x:0,y:500},data:{label:'来源图片',url:'/api/projects/'+f.project.id+'/assets?path='+encodeURIComponent('assets/manual/node/source.png')}});
  const asset=join(f.project.directory,'assets','manual','node','source.png');
  const {mkdirSync}=await import('node:fs');mkdirSync(dirname(asset),{recursive:true});writeFileSync(asset,bytes);
  await api('/api/canvases/'+f.canvasId,graph,'PUT');await init(f.project.id,f.canvasId);
  const added=await api(path(f.project.id,'/references/nodes'),{canvasId:f.canvasId,nodeId:'source-image'});
  expect(added.status).toBe(200);expect(added.data.url).toContain('node-reference');
  const image=await fetch(fixture.runtime.url+added.data.url);expect(image.status).toBe(200);
  expect(Buffer.from(await image.arrayBuffer())).toEqual(bytes);
});

test('B round media preflight checks each generation target with the selected model',async()=>{
  const f=await ordinary();let state=await init(f.project.id,f.canvasId);
  const updated=await api(path(f.project.id),{revision:state.revision,canvasId:f.canvasId,artifacts:{...state.artifacts,assets:[{id:'asset-one',kind:'product',title:'商品',prompt:'商品图',referenceIds:[],locked:false}],shots:[]}},'PUT');
  expect(updated.status).toBe(200);
  let result=await api(path(f.project.id,'/references/preflight'),{canvasId:f.canvasId,kind:'image',modelId:'qwen-image'});
  expect(result.status).toBe(200);expect(result.data.warnings).toHaveLength(0);
  const image=fixturePng(1);writeFileSync(join(f.project.directory,'sample.png'),image);
  const ref=(await api(path(f.project.id,'/references/files'),{path:'sample.png'})).data;
  state=(await api(path(f.project.id))).data;
  const many=Array.from({length:5},(_,index)=>{
    const name='sample-'+index+'.png';writeFileSync(join(f.project.directory,name),fixturePng(index));
    return {...ref,id:'ref-'+index,url:'/api/projects/'+f.project.id+'/files/content?path='+encodeURIComponent(name)};
  });
  fixture.runtime.database.query('UPDATE agent_projects SET data=? WHERE projectId=?').run(JSON.stringify({...state,references:[...state.references,...many],artifacts:{...state.artifacts,assets:[{...state.artifacts.assets[0],referenceIds:many.map(item=>item.id)}]}}),f.project.id);
  result=await api(path(f.project.id,'/references/preflight'),{canvasId:f.canvasId,kind:'image',modelId:'checkpoint'});
  expect(result.status).toBe(200);expect(result.data.warnings[0]?.count).toBe(5);
  expect(result.data.warnings[0]?.title).toBe('商品');
});

test('B round result cards keep historical media after the target canvas is deleted',async()=>{
  const f=await ordinary();await init(f.project.id,f.canvasId);
  const second=(await api(`/api/projects/${f.project.id}/canvases`,{name:'另一个画布'})).data;
  let state=await init(f.project.id,second.id);
  const shot={id:'history-shot',title:'历史镜头',script:'人物转身',prompt:'人物转身',duration:5,camera:'固定',narration:'',subtitle:'',assetIds:[],referenceIds:[],locked:false};
  const media={id:crypto.randomUUID(),targetId:shot.id,targetTitle:shot.title,kind:'image',signature:'history',nodeId:'old-node',requestId:crypto.randomUUID(),modelId:'gpt-image',modelName:'GPT 图片模型',modelSignature:'old',prompt:'人物转身',params:{},references:[],status:'succeeded',url:'/saved-history.png',createdAt:Date.now(),conversationId:'default',canvasId:f.canvasId};
  const row=fixture.runtime.database.query('SELECT data FROM agent_projects WHERE projectId=?').get(f.project.id) as {data:string};
  const root=JSON.parse(row.data) as AgentState;
  const persisted={...root,artifacts:{...root.artifacts,shots:[shot]},tasks:[media]};
  fixture.runtime.database.query('UPDATE agent_projects SET data=? WHERE projectId=?').run(JSON.stringify(persisted),f.project.id);
  expect((await api('/api/canvases/'+f.canvasId,undefined,'DELETE')).status).toBe(200);
  state=(await api(path(f.project.id,'?conversationId=default'))).data;
  const card=state.conversationTasks.find((task:any)=>task.id===media.id);
  expect(card).toMatchObject({url:'/saved-history.png',targetTitle:'历史镜头',canvasAvailable:false,targetAvailable:false});
  expect((await api(`/api/projects/${f.project.id}/agent/conversations/default`)).data.tasks.some((task:any)=>task.id===media.id)).toBe(true);
});
