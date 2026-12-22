<template>
  <section class="proposalCard" aria-label="创作修改提案">
    <header><strong>{{ proposal.kind==='canvas'?'画布修改建议':'创作方案' }}</strong><span>{{ {pending:'待采用',applied:'已应用',discarded:'已放弃'}[proposal.status] }}</span></header>
    <p class="scope">{{ proposal.scopeShotId?'仅调整指定镜头':'应用到提案所属画布' }} · {{ proposal.changes.length }} 项变化</p>
    <details v-for="(change,index) in proposal.changes" :key="index" :open="proposal.changes.length<=3">
      <summary>{{ change.title }} · {{ change.field }}</summary><small>修改前</small><pre>{{ change.before||'（空）' }}</pre><small>修改后</small><pre class="after">{{ change.after||'（空）' }}</pre>
    </details>
    <p v-if="!proposal.changes.length">保留当前方案，可按需开始制作。</p>
    <div v-if="proposal.status==='pending'" class="actions">
      <button class="primary" :disabled="disabled" @click="$emit('action',proposal,'apply')">应用到画布</button>
      <button v-if="proposal.kind==='artifacts'&&proposal.goal!=='plan'" :disabled="disabled" @click="$emit('action',proposal,'staged')">应用并分阶段制作</button>
      <button :disabled="disabled" @click="$emit('action',proposal,'discard')">放弃</button>
    </div>
  </section>
</template>
<script setup lang="ts">
import type { AgentProposal } from '../../../../../../shared/agentProject';
defineProps<{proposal:AgentProposal;disabled?:boolean}>();
defineEmits<{action:[proposal:AgentProposal,action:'apply'|'discard'|'staged']}>();
</script>
<style scoped>
.proposalCard{margin-top:12px;padding:12px;border:1px solid #3a4e68;border-radius:10px;background:#1b222c}.proposalCard header{display:flex;justify-content:space-between;gap:8px}.proposalCard header span,.scope{color:#94a8c2;font-size:11px}.proposalCard details{border-top:1px solid #303b49;padding:9px 0}.proposalCard summary{cursor:pointer;line-height:1.6}.proposalCard small{display:block;margin:8px 0 4px;color:#8d9aad}.proposalCard pre{margin:0;max-height:230px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;line-height:1.7;color:#99a3b1}.proposalCard .after{color:#d7e8ff}.actions{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}.actions button{border:1px solid #3b4b61;border-radius:6px;background:#263243;color:#cad7e8;padding:7px 10px;cursor:pointer;font:inherit}.actions .primary{background:#337cd0;border-color:#337cd0;color:#fff}.actions button:disabled{opacity:.5;cursor:default}
</style>
