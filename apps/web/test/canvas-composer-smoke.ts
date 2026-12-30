// Isolated browser regression for the compact node composer. No external model calls.
import {fixtureCanvasCommand} from '../../server/test/fixtures/canvasCommand';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fixturePng,imageCreationFixture} from '../../server/test/fixtures/imageCreation';
import {mediaToolPath, runFrameTool} from '../../server/src/modules/media/ffmpegFrames';
import {writeProjectAsset} from '../../server/src/modules/project/projectAssets';
const root=resolve(import.meta.dir,'../../..');
const directory=mkdtempSync(join(tmpdir(),'h3-composer-ui-'));
const artifacts=join(root,'.cache/canvas-composer-validation');
mkdirSync(artifacts,{recursive:true});
const fixture=await imageCreationFixture(directory,join(root,'build/web'));
fixture.store.saveDefaults({text:'text-b',image:'gpt-image',video:'cloud-video'});
fixture.runtime.database.query('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('modelSetupV1','1');
async function api(path:string,body?:any,method=body?'POST':'GET') {
 body=await fixtureCanvasCommand(fixture.runtime.url,path,body,method);
 const response=await fetch(fixture.runtime.url+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const result=await response.json(); assert(response.ok,result.message);return result.data;
}
const project=await api('/api/canvas-projects',{requestId:crypto.randomUUID(),name:'节点输入界面验证',directory});
const canvasId=project.firstCanvas.id;
const images=[];
for(let i=0;i<2;i++) {
 const result=await (await fetch(fixture.runtime.url+'/api/uploads?name=reference-'+i+'.png',{method:'POST',headers:{'Content-Type':'image/png'},body:fixturePng(i)})).json();
 assert.equal(result.code,201);images.push(result.data.url);
}
const portraitFile=join(directory,'portrait.mp4');
await runFrameTool('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=360x640:rate=10:duration=1','-c:v','libx264','-pix_fmt','yuv420p',mediaToolPath(portraitFile)]);
const portraitAsset=await writeProjectAsset(project.directory,canvasId,'portrait','portrait.mp4',readFileSync(portraitFile));
const portraitUrl='/api/projects/'+project.id+'/assets?'+new URLSearchParams({path:portraitAsset});
assert.equal((await fetch(fixture.runtime.url+portraitUrl)).status,200,'portrait video asset is available');
const portraitImage=await (await fetch(fixture.runtime.url+'/api/uploads?name=portrait.png',{method:'POST',headers:{'Content-Type':'image/png'},body:fixturePng(2,360,640)})).json();
const nodes=[
 {id:'text',type:'text',position:{x:80,y:180},data:{label:'文本',text:'两个人在海边散步',modelId:'text-b'}},
 {id:'image-a',type:'image',position:{x:390,y:100},data:{label:'参考图A',url:images[0]}},
 {id:'image-b',type:'image',position:{x:390,y:380},data:{label:'参考图B',url:images[1]}},
 {id:'image-gen',type:'imageGeneration',position:{x:750,y:180},data:{label:'图片生成',prompt:'参考【图片1】的主体和【图片2】的环境',modelId:'gpt-image',params:{ratio:'1:1',resolution:'standard',count:1,background:'auto'}}},
 {id:'portrait-image',type:'image',position:{x:1500,y:80},data:{label:'竖屏图片',url:portraitImage.data.url}},
 {id:'portrait-video',type:'video',position:{x:1750,y:80},data:{label:'竖屏视频',url:portraitUrl}},
 {id:'video-preview',type:'videoGeneration',position:{x:2000,y:80},data:{label:'竖屏视频结果',url:portraitUrl,params:{ratio:'9:16'}}},
 {id:'resized-image',type:'image',position:{x:2250,y:80},data:{label:'已调整图片',url:images[0],width:460,height:340}},
 {id:'agent-portrait-image',type:'imageGeneration',style:{width:'420px',height:'180px'},position:{x:2500,y:80},data:{width:420,height:180,agentKind:'image',agentManaged:true,targetId:'agent-portrait',shotId:'agent-portrait',label:'Agent竖屏分镜图',url:portraitImage.data.url}},
 {id:'agent-portrait-video',type:'videoGeneration',style:{width:'420px',height:'180px'},position:{x:2750,y:80},data:{width:420,height:180,agentKind:'video',agentManaged:true,targetId:'agent-portrait',shotId:'agent-portrait',label:'Agent竖屏视频',url:portraitUrl}},
 {id:'video-gen',type:'videoGeneration',position:{x:1100,y:180},data:{label:'视频生成',prompt:'镜头缓慢推进',modelId:'cloud-video',params:{ratio:'16:9',resolution:'720p',duration:5,fps:24}}},
].map(node=>({...node,data:{...node.data,projectId:project.id,canvasId,status:'idle'}}));
await api('/api/canvases/'+canvasId,{toonflowCanvas:true,version:2,nodes,edges:[
 {id:'a',source:'image-a',sourceHandle:'image',target:'image-gen',targetHandle:'reference'},
 {id:'b',source:'image-b',sourceHandle:'image',target:'image-gen',targetHandle:'reference'},
 {id:'t',source:'text',sourceHandle:'text',target:'image-gen',targetHandle:'prompt'},
],viewport:{x:40,y:120,zoom:.8},meta:{name:'输入界面验证'}},'PUT');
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
 await until("!!document.querySelector('[data-id=\"text\"]')&&!document.querySelector('.canvasLoading')&&!document.querySelector('.appShell')?.inert",'canvas ready');
 // Hide the assistant to examine the full canvas.
 await evaluate("[...document.querySelectorAll('.canvasControlsPanel button')].find(e=>e.getAttribute('aria-label')?.includes('助手'))?.click()");
 await choose('text');
 assert.equal(await evaluate("[...document.querySelectorAll('.nodeToolbarSurface button,.nodeComposer button')].some(e=>['生成图片','生成视频'].includes(e.textContent.trim()))"),false);
 await until("!document.querySelector('.nodeComposer .sendButton').disabled",'text model ready');
 await click('补充提示词','.nodeComposer');
 await until("document.querySelector('.nodeComposer textarea').value.includes('光线柔和')",'text supplemented');
 assert.equal(fixture.textRequests.at(-1).model,'text-b');
 assert.equal(fixture.imageRequests.length,0);
 passed.push('Text send supplements current prompt using the selected model');
 await screenshot('01-text-desktop');
 await choose('image-gen');
 await until("document.querySelectorAll('.nodeComposer .referenceList article').length===2",'two thumbnails');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:500,deviceScaleFactor:1,mobile:false});
 await Bun.sleep(200);
 const anchoredComposer=await evaluate("(()=>{const n=document.querySelector('[data-id=\"image-gen\"]').getBoundingClientRect(),p=document.querySelector('.nodeComposer').getBoundingClientRect();return {nodeBottom:n.bottom,panelTop:p.top,panelHeight:p.height,viewportHeight:innerHeight}})()");
 assert(anchoredComposer.nodeBottom+12+anchoredComposer.panelHeight>anchoredComposer.viewportHeight,'fixture leaves insufficient room below the node');
 assert(Math.abs(anchoredComposer.panelTop-anchoredComposer.nodeBottom-12)<=1,'composer stays below the node even at the viewport bottom '+JSON.stringify(anchoredComposer));
 await screenshot('02-image-anchored-below');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await Bun.sleep(200);
 passed.push('The prompt panel stays anchored below its node when the viewport has no room');
 assert.equal(await evaluate("!!document.querySelector('.nodeComposer .textPreview,.nodeComposer .composerHead,.nodeComposer .composerMore')"),false);
 await screenshot('02-image-desktop');
 await click('相机','.nodeComposer');
 await until("!![...document.querySelectorAll('.el-dialog')].find(e=>e.getClientRects().length&&e.textContent.includes('后续功能待添加'))",'placeholder dialog');
 await click('知道了','.el-dialog');
 await fill('.nodeComposer textarea','测试 @');
 await evaluate("(()=>{const e=document.querySelector('.nodeComposer textarea');e.focus();e.setSelectionRange(e.value.length,e.value.length);e.dispatchEvent(new Event('keyup',{bubbles:true}));})()");
 await until("document.querySelectorAll('.mentionMenu button').length===3",'mention references');
 await evaluate("document.querySelector('.mentionMenu button').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}))");
 await until("document.querySelector('.nodeComposer textarea').value==='测试 【图片1】'",'insert mention');
 await evaluate("document.querySelector('.referenceList article').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',altKey:true,bubbles:true,cancelable:true}))");
 await until("document.querySelector('.nodeComposer textarea').value==='测试 【图片2】'",'reference reorder');
 passed.push('Inline thumbnails, hidden text references, @ insertion and reorder keep the prompt aligned');
 await click('生成图片','.nodeComposer');
 await until("!![...document.querySelectorAll('.el-dialog')].find(e=>e.getClientRects().length&&e.textContent.includes('核对生成提交计划'))",'image generation preview');
 await click('确认并生成','.el-dialog');
 for (let i=0; i<100 && fixture.imageRequests.length < 1; i++) await Bun.sleep(100);
 assert.equal(fixture.imageRequests.length,1,'one image request submitted');
 const imageRequest = fixture.imageRequests.at(-1)!;
 assert(String(imageRequest.prompt || '').includes('测试 【图片2】'),'image prompt uses current editor text');
 assert(String(imageRequest.prompt || '').includes('光线柔和'),'hidden text reference is submitted');
 assert.equal(imageRequest.model, 'gpt-image-1','image request uses selected model');
 assert.equal(imageRequest.n, '1','image request uses selected count');
 assert.deepEqual(imageRequest.references, [fixturePng(1),fixturePng(0)].map(bytes=>bytes.toString('base64')),'image order follows reordered thumbnails');
 await until("!document.querySelector('.nodeComposer .sendButton').disabled",'image generation finished');
 passed.push('Image send submits current prompt, selected model parameters and ordered references');
 for(const width of [1440,1024,768,390]) {
  await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});await Bun.sleep(200);
  const bounds=await evaluate("(()=>{const a=document.querySelector('.nodeComposer').getBoundingClientRect(),b=document.querySelector('.nodeToolbarSurface').getBoundingClientRect();return {a:{left:a.left,right:a.right,top:a.top,bottom:a.bottom},b:{left:b.left,right:b.right,top:b.top,bottom:b.bottom},scroll:document.querySelector('.nodeComposer').scrollWidth,client:document.querySelector('.nodeComposer').clientWidth}})()");
  assert(bounds.a.left>=0&&bounds.a.right<=width+1,'composer viewport '+JSON.stringify({width,bounds}));
  assert(bounds.b.left>=0&&bounds.b.right<=width+1,'toolbar viewport '+JSON.stringify({width,bounds}));
  assert(bounds.scroll<=bounds.client+1,'composer overflow '+JSON.stringify({width,bounds}));
  await screenshot('03-image-'+width);
 }
 passed.push('Composer and toolbar fit 1440, 1024, 768 and 390 pixel viewports');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await choose('image-a');
 assert.equal(await evaluate("getComputedStyle(document.querySelector('.nodeComposer')).display"),'none');
 assert.equal(await evaluate("[...document.querySelectorAll('.nodeToolbarSurface button')].some(e=>['图生图','转视频'].includes(e.textContent.trim()))"),false);
 await screenshot('04-ordinary-image');
 await click('调整光线','.nodeToolbarSurface');
 await until("!![...document.querySelectorAll('.imageEditor nav button')].find(e=>e.classList.contains('active')&&e.textContent.trim()==='打光')",'existing light editor mode');
 await click('取消','.el-dialog');
 await choose('image-gen');
 await click('全屏预览','.nodeToolbarSurface');
 await until("!!document.querySelector('.el-dialog .fullscreenMedia')?.complete",'full preview');
 await evaluate("[...document.querySelectorAll('.el-dialog')].find(e=>e.getClientRects().length&&e.textContent.includes('全屏预览')).querySelector('.el-dialog__headerbtn').click()");
 const replacementPath=join(directory,'replacement.png');
 writeFileSync(replacementPath,fixturePng(3));
 const dom=await send('DOM.getDocument');
 const fileNode=await send('DOM.querySelector',{nodeId:dom.root.nodeId,selector:'.nodeToolbarSurface input[type=file]'});
 await send('DOM.setFileInputFiles',{nodeId:fileNode.nodeId,files:[replacementPath]});
 let replacementUrl='';
 for(let i=0;i<100;i++) {
  const saved=await api('/api/canvases/'+canvasId);
  const output=saved.nodes.find((node:any)=>node.id==='image-gen');
  if(output.data.mediaName==='replacement.png') { replacementUrl=output.data.url;assert(output.data.imageBatches?.length,'history survives replacement');break; }
  await Bun.sleep(100);
 }
 assert(replacementUrl,'replacement is persisted');
 await send('Page.reload');
 await Bun.sleep(700);
 await until("!!document.querySelector('[data-id=\"image-gen\"] .imageMediaCard img')&&!document.querySelector('.canvasLoading')",'reload replacement');
 await choose('image-gen');
 assert.equal(await evaluate("document.querySelector('[data-id=\"image-gen\"] .imageMediaCard img').getAttribute('src')"),replacementUrl,'replacement survives history restoration');
 passed.push('Existing image editor tools, fullscreen preview and result replacement remain functional after reload');
 for (const [id,selector,ratio] of [
  ['image-a','.assetMedia img',1.5],
  ['image-gen','.imageMediaCard > img',1.5],
  ['portrait-image','.assetMedia img',9/16],
  ['portrait-video','.assetMedia video',9/16],
  ['video-preview','.videoResultPreview > img, .videoResultPreview > video',9/16],
  ['agent-portrait-image','.agentMedia > img',9/16],
  ['agent-portrait-video','.agentMedia .videoResultPreview > img, .agentMedia .videoResultPreview > video',9/16]
 ] as const) {
  await choose(id);
  await until("(()=>{const n=document.querySelector('[data-id=\\\""+id+"\\\"]');const m=n.querySelector("+JSON.stringify(selector)+");return !!m && (m.videoWidth||m.naturalWidth)>0;})()",'media loaded '+id);
  await Bun.sleep(120);
  const geometry=await evaluate("(()=>{const n=document.querySelector('[data-id=\\\""+id+"\\\"]');const m=n.querySelector("+JSON.stringify(selector)+");const card=n.querySelector('.contentCard');return {width:m.offsetWidth,height:m.offsetHeight,cardWidth:card.offsetWidth,outerWidth:n.offsetWidth,border:getComputedStyle(card).borderTopWidth,outline:getComputedStyle(card).outlineStyle,background:getComputedStyle(m.parentElement).backgroundColor}})()");
  assert(Math.abs(geometry.width/geometry.height-ratio)<.02,id+' keeps natural aspect ratio '+JSON.stringify(geometry));
  assert(Math.max(geometry.width,geometry.height)>=350,id+' has larger preview '+JSON.stringify(geometry));
  assert(Math.abs(geometry.cardWidth-geometry.width)<=2,id+' fits media without side bars '+JSON.stringify(geometry));
  assert(Math.abs(geometry.outerWidth-geometry.width)<=2,id+' outer node fits media '+JSON.stringify(geometry));
  assert.equal(geometry.border,'0px',id+' has no card border');
  assert.equal(geometry.outline,'none',id+' has no selected frame');
  assert.equal(geometry.background,'rgba(0, 0, 0, 0)',id+' has no filled media surround');
 }
 for(const [id,name] of [['agent-portrait-image','06-agent-portrait-image'],['agent-portrait-video','07-agent-portrait-video']]) {
  await click('搜索画布节点');
  await fill('.nodeSearch input',id);
  await until("document.querySelectorAll('.nodeSearch .nodeResult').length===1",'find '+id);
  await evaluate("document.querySelector('.nodeSearch .nodeResult').click()");
  await Bun.sleep(300);
  await screenshot(name);
 }
 await choose('resized-image');
 assert.equal(await evaluate("document.querySelector('[data-id=\\\"resized-image\\\"] .nodeSkeleton').offsetWidth"),460,'preserves manual width');
 passed.push('Larger landscape, portrait and Agent image/video nodes fit intrinsic media with no outer border or side bars; manual width is preserved');
 await choose('video-gen');
 await until("!!document.querySelector('.videoSettingsSummary')",'video compact settings');
 await fill('.nodeComposer textarea','镜头从海面缓慢推进');
 await click('生成视频','.nodeComposer');
 await until("!![...document.querySelectorAll('.el-dialog')].find(e=>e.getClientRects().length&&e.textContent.includes('核对生成提交计划'))",'video generation preview');
 await click('确认并生成','.el-dialog');
 for (let i=0; i<100 && fixture.videoRequests.length < 1; i++) await Bun.sleep(100);
 assert.equal(fixture.videoRequests.length,1,'one video request submitted');
 const videoRequest = fixture.videoRequests.at(-1)!;
 assert.equal(videoRequest.model,'MiniMaxAI/MiniMax-H3','video request uses selected model');
 assert.equal(videoRequest.prompt,'生成内容：镜头从海面缓慢推进。','video uses current prompt');
 assert.equal(videoRequest.duration,5,'video request uses duration');
 fixture.controls.videoStatus = 'Failed';
 passed.push('Video send submits the current prompt, model and compact parameters');
 assert.equal(await evaluate("document.querySelectorAll('.nodeComposer .referenceSection,.nodeComposer .scriptReference').length"),0);
 await screenshot('05-video-desktop');
 assert.deepEqual(errors,[]);
 writeFileSync(join(artifacts,'report.json'),JSON.stringify({passed,errors},null,2));
 console.log(JSON.stringify({passed,artifacts},null,2));
} catch(error) { console.error(error); await screenshot('failure').catch(()=>{});throw error; }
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
