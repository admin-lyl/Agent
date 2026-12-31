import { expect, test } from 'bun:test';
import { createAgentActions, confirmAgentStage, agentStageSignature } from '../src/modules/agent/runtime/actions';
import { createProjectAgentRuntime } from '../src/modules/agent/runtime/runtime';
import { agentArtifactsSchema } from '../src/modules/agent/runtime/schema';
import { defaultAgentSettings, type AgentState } from '@h3-video/shared/agentProject';

function setup(staged=false){
  let state:AgentState={version:1,projectId:'project',canvasId:'canvas',revision:0,settings:{...defaultAgentSettings(),mode:staged?'staged':'auto'},
    artifacts:agentArtifactsSchema.parse({title:'工程',script:'',assets:[],shots:[{id:'shot',title:'镜头',script:'画面',prompt:'画面',duration:5}]}),
    references:[],messages:[],tasks:[],selections:{},updatedAt:0,
    run:{id:'run',status:'planning',phase:'planning',goal:'film',message:'制作',startedAt:0,taskCount:0,planned:false,toolDriven:true}};
  const controller=new AbortController(),context={projectId:'project',runId:'run',signal:controller.signal};
  let generated=0,merged=0,fail=false,ready=false;
  const read=()=>structuredClone(state),save=(value:AgentState)=>{state=structuredClone(value);};
  const actions=createAgentActions({...context,read,save,persist:save,modelName:'测试模型',
    apply:(state,artifacts)=>{state.artifacts=artifacts;state.revision++;},current:()=>ready,preflight:()=>{},prepareGenerate:()=>{},
    generate:async()=>{generated++;if(fail)throw Object.assign(Error('失败'),{errorCode:'TASK_FAILED'});return {taskId:'actual-task',url:'/actual-output'};},
    merge:async()=>{merged++;return {outputUrl:'/actual-film'};},film:()=>ready?{status:'done',outputUrl:'/actual-film'}:undefined});
  const write=()=>actions.write({operationId:'write',revision:0,goal:'film',artifacts:read().artifacts},context);
  return {actions,context,controller,read,save,write,counts:()=>({generated,merged}),ready:()=>{ready=true;},fail:(value:boolean)=>{fail=value;}};
}

test('proposal-only execution blocks direct writes, media and merges at the tool boundary',async()=>{
  const f=setup(),state=f.read();state.run!.executionMode='plan';state.run!.planned=true;state.run!.status='running';f.save(state);
  expect(()=>f.write()).toThrow('需要先保存修改提案');
  await expect(f.actions.generate({operationId:'media',revision:0,kind:'image',targetIds:['shot']},f.context)).rejects.toThrow('先出方案');
  await expect(f.actions.merge({operationId:'merge',revision:0},f.context)).rejects.toThrow('先出方案');
  expect(f.counts()).toEqual({generated:0,merged:0});expect(f.read().revision).toBe(0);expect(f.read().run?.operations||[]).toHaveLength(0);
});

test('project receipts survive reload, replay before revision check, and reject changed parameters',()=>{
  const f=setup(),input={operationId:'write',revision:0,goal:'film' as const,artifacts:f.read().artifacts};
  const result=f.actions.write(input,f.context);expect(f.read().revision).toBe(1);
  f.save(JSON.parse(JSON.stringify(f.read())));
  expect(f.actions.write(input,f.context)).toEqual(result);expect(f.read().revision).toBe(1);
  expect(()=>f.actions.write({...input,goal:'images'},f.context)).toThrow('不同参数');
  expect(()=>f.actions.write({...input,operationId:'new'},f.context)).toThrow('修订号');
  expect(f.read().run?.operations).toHaveLength(1);
});

test('media receipts prevent duplicate work and explicit recovery reuses interrupted operation',async()=>{
  const f=setup();f.write();const input={operationId:'media',revision:1,kind:'image' as const,targetIds:['shot']};
  const result=await f.actions.generate(input,f.context);
  expect(f.read().run?.operations?.at(-1)?.input).toEqual(input);
  expect(await f.actions.generate(input,f.context)).toEqual(result);expect(f.counts().generated).toBe(1);
  const state=f.read();state.run!.operations!.find(op=>op.id==='media')!.status='interrupted';f.save(state);
  await f.actions.generate(input,f.context);expect(f.read().run?.operations?.filter(op=>op.id==='media')).toHaveLength(1);
  expect(f.read().run?.operations?.at(-1)?.status).toBe('done');
});

test('failed media cannot replay until an explicit recovery, while invalid targets create no receipt',async()=>{
  const f=setup();f.write();f.fail(true);const input={operationId:'media',revision:1,kind:'image' as const,targetIds:['shot']};
  await expect(f.actions.generate({...input,targetIds:['missing']},f.context)).rejects.toMatchObject({errorCode:'TARGET_NOT_FOUND'});
  expect(f.read().run?.operations).toHaveLength(1);
  await expect(f.actions.generate(input,f.context)).rejects.toMatchObject({errorCode:'TASK_FAILED'});
  await expect(f.actions.generate(input,f.context)).rejects.toMatchObject({errorCode:'AGENT_OPERATION_FAILED'});
  await expect(f.actions.generate({...input,operationId:'bypass'},f.context)).rejects.toMatchObject({errorCode:'AGENT_OPERATION_FAILED'});
  expect(f.counts().generated).toBe(1);
  const state=f.read();state.run!.operations!.at(-1)!.status='interrupted';f.save(state);f.fail(false);
  await f.actions.generate(input,f.context);expect(f.counts().generated).toBe(2);
});

test('stages require confirmed current prerequisites and unchanged confirmations are not reopened',async()=>{
  const f=setup(true);f.write();
  await expect(f.actions.generate({operationId:'early',revision:1,kind:'image',targetIds:['shot']},f.context)).rejects.toMatchObject({errorCode:'AGENT_STAGE_CONFIRMATION_REQUIRED'});
  f.actions.deliver({operationId:'plan',revision:1,stage:'planning',summary:'检查方案'},f.context);
  expect(f.actions.shouldYield()).toBe(true);expect(f.read().run?.status).toBe('paused');
  const state=f.read();confirmAgentStage(state);state.run!.status='running';f.save(state);
  f.actions.deliver({operationId:'repeat-plan',revision:1,stage:'planning',summary:'再次提交'},f.context);
  expect(f.read().messages).toHaveLength(1);expect(f.read().run?.status).toBe('running');
  expect(f.read().run?.checkpoints?.[0]?.status).toBe('confirmed');
  await f.actions.generate({operationId:'image',revision:1,kind:'image',targetIds:['shot']},f.context);
  expect(()=>f.actions.deliver({operationId:'unfinished',revision:1,stage:'images',summary:'伪造完成'},f.context)).toThrow('尚未齐全');
  f.ready();f.actions.deliver({operationId:'images',revision:1,stage:'images',summary:'检查分镜图'},f.context);
  const changed=f.read();changed.run!.goal='video';expect(()=>confirmAgentStage(changed)).toThrow('工程已变化');
});

test('stage fingerprints exclude later selections and film delivery requires real output',()=>{
  const f=setup();f.write();const original=f.read();
  const changed=f.read();changed.selections['video:shot']='new-video';
  expect(agentStageSignature(changed,'planning')).toBe(agentStageSignature(original,'planning'));
  expect(agentStageSignature(changed,'images')).toBe(agentStageSignature(original,'images'));
  expect(agentStageSignature(changed,'video')).not.toBe(agentStageSignature(original,'video'));
  expect(()=>f.actions.deliver({operationId:'film',revision:1,stage:'film',summary:'成片完成'},f.context)).toThrow('尚未齐全');
  f.ready();const result=f.actions.deliver({operationId:'film',revision:1,stage:'film',summary:'成片完成'},f.context);
  expect(result).toMatchObject({outputUrl:'/actual-film',finished:true});expect(f.read().run?.status).toBe('done');
});

test('review notes do not invalidate stage confirmation but production edits do',()=>{
  const f=setup(true);f.write();
  f.actions.deliver({operationId:'plan',revision:1,stage:'planning',summary:'检查方案'},f.context);
  const reviewed=f.read();
  reviewed.artifacts.shots[0]!.imageReview={status:'changes_requested',notes:'服装颜色待调整',taskId:'image-1'};
  reviewed.artifacts.shots[0]!.reviewHistory=[{kind:'image',status:'changes_requested',notes:'服装颜色待调整',taskId:'image-1',createdAt:1}];
  reviewed.revision++;
  expect(agentStageSignature(reviewed,'planning')).toBe(reviewed.run!.checkpoints![0]!.signature);
  confirmAgentStage(reviewed);
  expect(reviewed.run!.checkpoints![0]!.status).toBe('confirmed');
  reviewed.artifacts.shots[0]!.prompt='镜头画面和服装改变';
  expect(agentStageSignature(reviewed,'planning')).not.toBe(reviewed.run!.checkpoints![0]!.signature);
});

test('runtime enforces reads and schema before any write or arbitrary media arguments',async()=>{
  const f=setup(),runtime=createProjectAgentRuntime({...f.context,actions:f.actions,readProject:f.read,record:()=>{}});
  const input={operationId:'write',revision:0,goal:'film',artifacts:f.read().artifacts};
  await expect(runtime.execute('project.update',input)).rejects.toMatchObject({errorCode:'AGENT_CONTEXT_REQUIRED'});
  for(const path of ['SKILL.md','references/planning.md','references/continuity.md','references/media.md'])await runtime.execute('skills.read',{name:'workflow',path});
  await runtime.execute('project.read',{});await runtime.execute('project.update',input);
  await expect(runtime.execute('media.generate',{operationId:'forged',revision:1,kind:'image',targetIds:['shot'],url:'https://forged.invalid',modelId:'forged'})).rejects.toMatchObject({errorCode:'AGENT_TOOL_INPUT_INVALID'});
  expect(f.counts().generated).toBe(0);
  f.controller.abort();await expect(runtime.execute('media.generate',{operationId:'cancelled',revision:1,kind:'image',targetIds:['shot']})).rejects.toThrow();
  expect(f.read().run?.operations).toHaveLength(1);
});

test('invalid project operation format is diagnosed without changing the project or saving raw arguments',async()=>{
  const f=setup(),events:any[]=[],runtime=createProjectAgentRuntime({...f.context,actions:f.actions,readProject:f.read,record:event=>events.push(event)});
  const failure=await runtime.execute('project.update',{operationId:'invalid operation private-marker',revision:0,goal:'film',artifacts:f.read().artifacts}).catch(error=>error);
  expect(failure.errorCode).toBe('AGENT_TOOL_INPUT_INVALID');
  expect(failure.message).toContain('operationId');expect(failure.message).toContain('1–128');
  expect(f.read().revision).toBe(0);expect(f.read().run?.operations).toBeUndefined();
  expect(events.at(-1).validationIssues).toEqual([expect.objectContaining({path:'operationId',code:'invalid_format'})]);
  expect(JSON.stringify(events)).not.toContain('private-marker');expect(JSON.stringify(events)).not.toContain('原工程');
});
