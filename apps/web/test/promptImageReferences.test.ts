import {expect,test} from 'bun:test';
import {remapPromptImages, validatePromptImages} from '@h3-video/shared/promptImageReferences';
test('reordering references keeps each prompt marker attached to its original image',()=>{
 expect(remapPromptImages('【图片1】是人物，【图片2】是场景。',['person','scene'],['scene','person'])).toBe('【图片2】是人物，【图片1】是场景。');
});
test('removing an image preserves an explicit invalid marker instead of silently using a different image',()=>{
 const prompt=remapPromptImages('【图片1】保持人物，参考【图片2】',['person','scene'],['scene']);
 expect(prompt).toBe('【图片引用已移除】保持人物，参考【图片1】');
 expect(()=>validatePromptImages(prompt,1)).toThrow('已移除');
 expect(()=>validatePromptImages('参考【图片2】',1)).toThrow('不存在');
 expect(()=>validatePromptImages('参考【图片1】',1)).not.toThrow();
});


test('connection changes update a closed editor while undo restores prompt and reference order together',async()=>{
 const {ref,nextTick}=await import('vue');
 const {usePromptReferenceSync}=await import('../src/pages/canvas/usePromptReferenceSync');
 const keys=ref(['person','scene']), prompt=ref('【图片1】是人物，【图片2】是场景');
 const stop=usePromptReferenceSync(()=>keys.value,()=>prompt.value,value=>{prompt.value=value;});
 keys.value=['scene','person'];
 await nextTick();
 expect(prompt.value).toBe('【图片2】是人物，【图片1】是场景');
 keys.value=['person','scene']; prompt.value='【图片1】是人物，【图片2】是场景';
 await nextTick();
 expect(prompt.value).toBe('【图片1】是人物，【图片2】是场景');
 keys.value=['scene'];
 await nextTick();
 expect(prompt.value).toBe('【图片引用已移除】是人物，【图片1】是场景');
 stop();
});

test('renaming a text source updates its reference tag but ambiguous names stay untouched',async()=>{
 const {ref,nextTick}=await import('vue');
 const {usePromptTextReferenceSync}=await import('../src/pages/canvas/usePromptReferenceSync');
 const refs=ref([{key:'["script","text"]',name:'分镜脚本'}]);
 const prompt=ref('参考【文本：分镜脚本】生成首帧');
 const stop=usePromptTextReferenceSync(()=>refs.value,()=>prompt.value,value=>{prompt.value=value;});
 refs.value=[{key:'["script","text"]',name:'第一镜脚本'}];
 await nextTick();
 expect(prompt.value).toBe('参考【文本：第一镜脚本】生成首帧');
 refs.value=[{key:'["script","text"]',name:'第一镜脚本'},{key:'["script2","text"]',name:'第一镜脚本'}];
 await nextTick();
 expect(prompt.value).toBe('参考【文本：第一镜脚本】生成首帧');
 stop();
});
