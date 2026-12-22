<template>
  <div class="assistantText">
    <template v-for="(block,index) in blocks" :key="index">
      <pre v-if="block.kind==='code'"><code>{{ block.text }}</code></pre>
      <component :is="block.kind" v-else><template v-for="(part,at) in inline(block.text)" :key="at"><strong v-if="part.kind==='bold'">{{ part.text }}</strong><code v-else-if="part.kind==='code'">{{ part.text }}</code><span v-else>{{ part.text }}</span></template></component>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
const props=defineProps<{text:string}>();
const blocks=computed(()=>{
  const result:{kind:string;text:string}[]=[],lines=props.text.split('\n');let code:string[]|undefined;
  for(const line of lines){
    if(/^\s*```/.test(line)){if(code){result.push({kind:'code',text:code.join('\n')});code=undefined;}else code=[];continue;}
    if(code){code.push(line);continue;}if(!line.trim())continue;
    const heading=line.match(/^#{1,6}\s+(.+)/);
    result.push({kind:heading?'h4':line.startsWith('> ')?'blockquote':'p',text:heading?heading[1]!:line.replace(/^> /,'').replace(/^\s*[-*+]\s+/,'• ')});
  }
  if(code)result.push({kind:'code',text:code.join('\n')});return result;
});
function inline(value:string){return value.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map(text=>text.startsWith('**')&&text.endsWith('**')?{kind:'bold',text:text.slice(2,-2)}:text.startsWith('`')&&text.endsWith('`')?{kind:'code',text:text.slice(1,-1)}:{kind:'text',text});}
</script>
<style scoped>
.assistantText{line-height:1.85;overflow-wrap:anywhere}.assistantText p{margin:5px 0;white-space:pre-wrap}.assistantText h4{font-size:13px;margin:14px 0 6px;color:#eef3fb}.assistantText pre{white-space:pre-wrap;background:#11151b;border:1px solid #2b3441;padding:10px;border-radius:8px;overflow:auto}.assistantText code{font-size:11px;background:#252d39;border-radius:3px;padding:1px 4px}.assistantText blockquote{border-left:2px solid #6d96c7;margin:8px 0;padding-left:10px;color:#aab9cc}
</style>
