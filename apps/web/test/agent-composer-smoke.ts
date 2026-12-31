// Browser regression: managed node editors and actual fixture model dispatch.
import {fixtureCanvasCommand} from '../../server/test/fixtures/canvasCommand';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fixturePng} from '../../server/test/fixtures/imageCreation';
import {attachmentFixture} from '../../server/test/fixtures/creationAttachments';
import {defaultAgentSettings,agentNodeId,type AgentState} from '@h3-video/shared/agentProject';
import {mediaToolPath,runFrameTool} from '../../server/src/modules/media/ffmpegFrames';
const root=resolve(import.meta.dir,'../../..'),directory=mkdtempSync(join(tmpdir(),'h3-agent-composer-'));
const artifacts=join(root,'.cache/agent-composer-validation');mkdirSync(artifacts,{recursive:true});
const fixture=await attachmentFixture(directory,join(root,'build/web'));
fixture.store.saveDefaults({text:'vision',image:'gpt-image',video:'cloud-video'});
async function api(path:string,body?:any,method=body?'POST':'GET') {
 body=await fixtureCanvasCommand(fixture.runtime.url,path,body,method);
 const response=await fetch(fixture.runtime.url+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const result=await response.json();assert(response.ok,result.message);return result.data;
}
const videoFile=join(directory,'fixture.mp4');
await runFrameTool('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=160x288:rate=24:duration=5','-c:v','libx264','-pix_fmt','yuv420p',mediaToolPath(videoFile)]);
fixture.controls.videoBytes=readFileSync(videoFile);fixture.controls.videoStatus='Succeed';
const upload=await fetch(fixture.runtime.url+'/api/creation-attachments?name=source.png',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:fixturePng(2)});
const sourceImage=(await upload.json()).data;
fixture.controls.rewrite={reply:'建立节点编辑方案',goal:'plan',artifacts:{title:'节点编辑验证',script:'纸船',characters:'',setting:'水面',style:'写实',assets:[],output:{width:160,height:288,fps:24},shots:[{id:'shot',title:'纸船',scene:'水面',script:'纸船静置',prompt:'旧共享提示词',duration:5,camera:'缓慢推进',narration:'',subtitle:'',assetIds:[],referenceIds:[sourceImage.id],locked:false}]}};
const project=await api('/api/agent-projects',{requestId:crypto.randomUUID(),name:'Agent 节点输入验证',directory,prompt:'仅建立方案',attachmentIds:[sourceImage.id],settings:{...defaultAgentSettings(),executionMode:'auto'}});
let state:AgentState;
async function settled(){for(let i=0;i<500;i++){const value=await api('/api/projects/'+project.id+'/agent') as AgentState;if(['done','paused','failed'].includes(value.run?.status||''))return value;await Bun.sleep(50);}throw Error('Agent did not settle');}
state=await settled();assert.equal(state.run?.status,'done',state.run?.error);
const canvasId=state.canvasId;
const imageModel=fixture.store.models('image').find(model=>model.id==='gpt-image')!,videoModel=fixture.store.models('video').find(model=>model.id==='cloud-video')!;
fixture.store.addModel(imageModel.providerId,{...imageModel,displayName:'节点图片模型',modelKey:'gpt-image-1.5'},'node-image');
fixture.store.addModel(videoModel.providerId,{...videoModel,displayName:'节点视频模型',modelKey:'node-video-model'},'node-video');
const imageId=agentNodeId('image','shot'),videoId=agentNodeId('video','shot');
const edge = process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = join(directory, 'browser');
const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, nextId = 0;
const errors: string[] = [], passed: string[] = [];
const pending = new Map<number, {
    resolve: (data: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();

function send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(Error('CDP timeout: ' + method));
        }, 15000);
        pending.set(id, {resolve, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

const visible = (selector: string) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length)`;

async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ': ' + await evaluate('document.body.innerText.slice(-5000)'));
}

async function click(label: string, scope = 'body') {
    const target = `[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(e=>e.getClientRects().length && (e.textContent.trim()===${JSON.stringify(label)} || e.getAttribute('aria-label')===${JSON.stringify(label)} || e.querySelector(':scope > span')?.textContent.trim()===${JSON.stringify(label)}))`;
    await until(`!!(${target}) && !(${target}).disabled`, 'Button unavailable: ' + label);
    await evaluate(`(${target}).click()`);
}

async function fill(selector: string, value: string, event = 'input') {
    await until(`!!(${visible(selector)}) && !(${visible(selector)}).disabled`, 'Field unavailable: ' + selector);
    await evaluate(`(()=>{const e=${visible(selector)};e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));})()`);
}

async function screenshot(name: string) {
    const result = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(artifacts, name + '.png'), Buffer.from(result.data, 'base64'));
}


async function choose(id:string) {
 await until("!!document.querySelector('[data-id=\""+id+"\"] .titleBar')",'node mounted '+id);
 await evaluate("document.querySelector('[data-id=\""+id+"\"] .titleBar').click()");
 await until("!!document.querySelector('[data-id=\""+id+"\"] .nodeSkeleton.selected')",'select '+id);
 await Bun.sleep(150);
}
async function key(key:string,modifiers=0) { await send('Input.dispatchKeyEvent',{type:'keyDown',key,modifiers});await send('Input.dispatchKeyEvent',{type:'keyUp',key,modifiers}); }
try {
 const portFile=join(profile,'DevToolsActivePort');
 for(let i=0;i<100&&!existsSync(portFile);i++)await Bun.sleep(100);
 assert(existsSync(portFile));
 const port=readFileSync(portFile,'utf8').split(/\r?\n/)[0];
 const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 socket=new WebSocket(targets.find((target:any)=>target.type==='page').webSocketDebuggerUrl);
 await new Promise((ok,no)=>{socket!.addEventListener('open',ok,{once:true});socket!.addEventListener('error',no,{once:true});});
 socket.addEventListener('message',event=>{
  const message=JSON.parse(String(event.data)),request=pending.get(message.id);
  if(request){clearTimeout(request.timer);pending.delete(message.id);message.error?request.reject(Error(JSON.stringify(message.error))):request.resolve(message.result);}
  if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);
 });
 await send('Runtime.enable');await send('Page.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:fixture.runtime.url+'/?project='+project.id+'&canvas='+canvasId});
 await until("!!document.querySelector('.canvasWorkspace')&&!document.querySelector('.canvasLoading')&&!document.querySelector('.appShell')?.inert",'canvas ready');
 async function focusNode(id:string){
  await click('搜索画布节点');await fill('.nodeSearch input',id);
  await until("document.querySelectorAll('.nodeSearch .nodeResult').length===1",'find node '+id);
  await evaluate("document.querySelector('.nodeSearch .nodeResult').click()");await choose(id);
 }
 async function selectModel(label:string){
  await evaluate("document.querySelector('.nodeComposer .modelSelect .el-select__wrapper').click()");
  await until("[...document.querySelectorAll('.el-select-dropdown__item')].some(e=>e.getClientRects().length&&e.textContent.includes("+JSON.stringify(label)+"))",'model option '+label);
  await evaluate("[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.getClientRects().length&&e.textContent.includes("+JSON.stringify(label)+")).click()");
 }
 await focusNode(imageId);
 await until("!!document.querySelector('.nodeComposer .agentPromptPanel')&&!document.querySelector('.nodeComposer .sendButton')?.disabled",'image editor');
 assert.equal(await evaluate("document.querySelectorAll('.nodeComposer .agentCard,.nodeComposer details,.nodeComposer .waiting').length"),0);
 assert.equal(await evaluate("document.querySelectorAll('.nodeComposer .agentPromptReferences img').length"),1);
 assert((await evaluate("document.querySelector('.nodeComposer textarea').value")).includes('旧共享提示词'));
 const imagePrompt='UI图片专属：红色纸船，静态俯拍';
 await fill('.nodeComposer textarea',imagePrompt);await selectModel('节点图片模型');
 await Bun.sleep(2000);assert.equal(await evaluate("document.querySelector('.nodeComposer textarea').value"),imagePrompt,'poll does not replace draft');
 await send('Page.reload');await until("!!document.querySelector('.canvasWorkspace')&&!document.querySelector('.canvasLoading')",'reloaded');
 await focusNode(imageId);await until("!!document.querySelector('.nodeComposer textarea')",'draft restored');
 assert.equal(await evaluate("document.querySelector('.nodeComposer textarea').value"),imagePrompt,'reload restores node draft');
 await click('生成图片','.nodeComposer');
 await until("!!("+visible('.productionPlan')+") && ("+visible('.productionPlan pre')+")?.textContent==="+JSON.stringify(imagePrompt),'image confirmation');
 assert.equal(await evaluate('('+visible('.productionPlan pre')+').textContent'),imagePrompt);
 assert((await evaluate("document.querySelector('.productionPlan').textContent")).includes('节点图片模型'));
 await screenshot('01-image-confirmation');await click('确认提交生成','.productionPlan');
 for(let i=0;i<200&&!fixture.imageRequests.length;i++)await Bun.sleep(50);
 assert.equal(fixture.imageRequests.length,1);assert.equal(fixture.imageRequests[0].prompt,imagePrompt);
 assert.equal(fixture.imageRequests[0].model,'gpt-image-1.5');assert.deepEqual(fixture.imageRequests[0].references,[fixturePng(2).toString('base64')]);
 state=await settled();assert.equal(state.run?.status,'done',state.run?.error);
 assert.equal(state.artifacts.shots[0]?.imagePrompt,imagePrompt);assert.equal(state.artifacts.shots[0]?.videoPrompt,undefined);
 passed.push('Managed image sends current prompt and selected model with its reference; unsaved input survives polling and reload');
 await focusNode(videoId);await until("!!document.querySelector('.nodeComposer textarea')&&!document.querySelector('.nodeComposer .sendButton').disabled",'video editor');
 assert.equal(await evaluate("document.querySelectorAll('.nodeComposer .agentPromptReferences img').length"),1);
 const videoPrompt='UI视频专属：蓝色纸船向前漂流，镜头跟随';
 await fill('.nodeComposer textarea',videoPrompt);await selectModel('节点视频模型');
 await click('生成视频','.nodeComposer');await until("!!("+visible('.productionPlan')+") && ("+visible('.productionPlan pre')+")?.textContent==="+JSON.stringify(videoPrompt),'video confirmation');
 assert.equal(await evaluate('('+visible('.productionPlan pre')+').textContent'),videoPrompt);
 await click('确认提交生成','.productionPlan');
 for(let i=0;i<200&&!fixture.videoRequests.length;i++)await Bun.sleep(50);
 assert.equal(fixture.videoRequests.length,1);assert.equal(fixture.videoRequests[0].prompt,videoPrompt);assert.equal(fixture.videoRequests[0].model,'node-video-model');
 assert.equal(fixture.videoRequests[0].images.length,1);
 state=await settled();assert.equal(state.run?.status,'done',state.run?.error);assert.equal(state.artifacts.shots[0]?.imagePrompt,imagePrompt);assert.equal(state.artifacts.shots[0]?.videoPrompt,videoPrompt);
 await until("!!document.querySelector('.nodeToolbarSurface .viewVideoFrames')",'frame review in toolbar');
 assert.equal(await evaluate("document.querySelectorAll('.nodeComposer .viewVideoFrames').length"),0);
 await screenshot('02-video-generated');
 passed.push('Managed video sends its own prompt/model and this shot image as the first frame; frame review stays in toolbar');
 for(const width of [1440,1024,768,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});await Bun.sleep(250);
  const box=await evaluate("(()=>{const e=document.querySelector('.nodeComposer'),r=e.getBoundingClientRect();return {left:r.left,right:r.right,scroll:e.scrollWidth,client:e.clientWidth}})()");
  assert(box.left>=0&&box.right<=width+1&&box.scroll<=box.client+1,JSON.stringify({width,box}));await screenshot('03-video-'+width);
 }
 passed.push('Agent composer fits desktop, tablet and phone widths with no horizontal overflow');
 assert.deepEqual(errors,[]);writeFileSync(join(artifacts,'report.json'),JSON.stringify({passed,errors},null,2));console.log(JSON.stringify({passed,artifacts},null,2));
} catch(error) { console.error(error); await screenshot('failure').catch(()=>{}); throw error; }
finally {
 fixture.controls.videoStatus='Failed';
 for(const request of pending.values())clearTimeout(request.timer);
 socket?.close();
 if(browser.exitCode===null) {
  browser.kill();
  await Promise.race([new Promise(done=>browser.once('exit',done)),Bun.sleep(3000)]);
 }
 await fixture.close();
 if(dirname(directory)!==resolve(tmpdir()))throw Error('Unexpected directory');
 for(let attempt=0;attempt<30;attempt++) {
  try {rmSync(directory,{recursive:true,force:true,maxRetries:2,retryDelay:100});break;}
  catch(error) {if(attempt===29)throw error;await Bun.sleep(200);}
 }
}
