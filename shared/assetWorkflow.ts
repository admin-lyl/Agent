import type { AgentArtifacts, AgentAsset, AgentShot } from './agentProject';

type Review = NonNullable<AgentAsset['review'] | AgentShot['review']>;
export function reviewNeedsChanges(review: Review | undefined, versionId: string | undefined): boolean {
  return review?.status === 'changes_requested' && (!review.taskId || review.taskId === versionId);
}
export function reviewApproved(review: Review | undefined, versionId: string | undefined): boolean {
  return review?.status === 'approved' && !!versionId && review.taskId === versionId;
}

export function assetAncestors(assets: AgentAsset[], asset: AgentAsset): AgentAsset[] {
  const byId = new Map(assets.map(item => [item.id, item]));
  const chain: AgentAsset[] = [];
  const seen = new Set([asset.id]);
  for (let parentId = asset.parentId; parentId && !seen.has(parentId);) {
    const parent = byId.get(parentId);
    if (!parent) break;
    chain.unshift(parent);
    seen.add(parentId);
    parentId = parent.parentId;
  }
  return chain;
}

/** A view may be derived from a look, whose parent is the character. */
export function assetBelongsTo(assets: AgentAsset[], childId: string, ancestorId: string): boolean {
  const child = assets.find(item => item.id === childId);
  return !!child && (child.id === ancestorId || assetAncestors(assets, child).some(item => item.id === ancestorId));
}

export function shotAssetIssues(artifacts: Pick<AgentArtifacts, 'assets'>, shot: Pick<AgentShot, 'assetIds' | 'characterLooks'>): string[] {
  const assets = artifacts.assets;
  const byId = new Map(assets.map(item => [item.id, item]));
  const issues: string[] = [];
  const seenCharacters = new Set<string>();
  const bindings = shot.characterLooks || [];
  for (const binding of bindings) {
    const character = byId.get(binding.characterId), look = byId.get(binding.lookId);
    if (seenCharacters.has(binding.characterId)) issues.push('同一镜头重复绑定角色：' + (character?.title || binding.characterId));
    seenCharacters.add(binding.characterId);
    if (character?.kind !== 'character') issues.push('人物身份不存在：' + binding.characterId);
    if (look?.kind !== 'look' || !assetBelongsTo(assets, binding.lookId, binding.characterId)) issues.push('造型不属于该人物：' + binding.lookId);
    if (!shot.assetIds.includes(binding.characterId)) issues.push('镜头缺少人物身份资产：' + binding.characterId);
    if (!shot.assetIds.includes(binding.lookId)) issues.push('镜头缺少造型资产：' + binding.lookId);
    for (const viewId of binding.viewIds || []) {
      const view = byId.get(viewId);
      if (view?.kind !== 'view' || !assetBelongsTo(assets, viewId, binding.lookId)) issues.push('视图不属于本镜造型：' + viewId);
      if (!shot.assetIds.includes(viewId)) issues.push('镜头缺少视图资产：' + viewId);
    }
  }
  for (const id of shot.assetIds) {
    const asset = byId.get(id);
    if (!asset) { issues.push('镜头绑定的资产不存在：' + id); continue; }
    if (asset.kind === 'look') {
      const character = assetAncestors(assets, asset).find(item => item.kind === 'character');
      if (character && bindings.some(item => item.characterId === character.id && item.lookId !== id)) issues.push('同一镜头绑定互斥造型：' + asset.title);
    }
    if (asset.kind === 'view' && bindings.length) {
      const matching = bindings.some(item => assetBelongsTo(assets, id, item.lookId) || item.viewIds?.includes(id));
      if (!matching && assetAncestors(assets, asset).some(item => item.kind === 'character')) issues.push('镜头引用了另一套造型的视图：' + asset.title);
    }
  }
  const looksByCharacter = new Map<string, string>();
  for (const id of shot.assetIds) {
    const asset = byId.get(id);
    if (!asset) continue;
    const look = asset.kind === 'look' ? asset : assetAncestors(assets, asset).find(item => item.kind === 'look');
    if (!look) continue;
    const character = assetAncestors(assets, look).find(item => item.kind === 'character');
    if (!character) continue;
    const previous = looksByCharacter.get(character.id);
    if (previous && previous !== look.id) issues.push('同一镜头绑定互斥造型：' + character.title);
    looksByCharacter.set(character.id, look.id);
  }
  return [...new Set(issues)];
}

export function assetWorkflowIssues(artifacts: AgentArtifacts): Array<{ targetId: string; title: string; message: string }> {
  const issues: Array<{ targetId: string; title: string; message: string }> = [];
  const assets = artifacts.assets;
  for (const asset of assets) {
    const parent = assets.find(item => item.id === asset.parentId);
    if (asset.kind === 'look' && parent?.kind !== 'character') issues.push({ targetId: asset.id, title: asset.title, message: '造型的上游必须是人物身份' });
    if (asset.kind === 'view' && !['character','look','product','prop','scene'].includes(parent?.kind || '')) issues.push({ targetId: asset.id, title: asset.title, message: '视图的上游资产类型无效' });
  }
  for (const shot of artifacts.shots) for (const message of shotAssetIssues(artifacts, shot)) issues.push({ targetId: shot.id, title: shot.title, message });
  return issues;
}

/** Adjacent-shot continuity needs human review because a costume change may be intentional. */
export function shotContinuityIssues(artifacts: AgentArtifacts): Array<{ targetId: string; title: string; message: string }> {
  const result: Array<{ targetId: string; title: string; message: string }> = [];
  const assets = artifacts.assets;
  for (let index = 1; index < artifacts.shots.length; index++) {
    const previous = artifacts.shots[index - 1]!, current = artifacts.shots[index]!;
    for (const character of assets.filter(item => item.kind === 'character' && previous.assetIds.includes(item.id) && current.assetIds.includes(item.id))) {
      const look = (shot: AgentShot) => shot.characterLooks?.find(item => item.characterId === character.id)?.lookId
        || shot.assetIds.find(id => assets.some(item => item.id === id && item.kind === 'look' && item.parentId === character.id));
      const before = look(previous), after = look(current);
      if (before && !after) result.push({ targetId: current.id, title: current.title, message: `人物「${character.title}」在上一镜使用造型，本镜缺少造型绑定，请确认是否只用人物主参考` });
      else if (before && after && before !== after) result.push({ targetId: current.id, title: current.title, message: `人物「${character.title}」与上一镜造型不同，请确认换装发生在此镜头前` });
    }
  }
  return result;
}

export function assetProductionPrompt(asset: AgentAsset): string {
  const details = [
    asset.storyPhase && `剧情阶段：${asset.storyPhase}`,
    asset.clothing && `服装：${asset.clothing}`,
    asset.hairMakeup && `发型与妆容：${asset.hairMakeup}`,
    asset.accessories && `配饰：${asset.accessories}`,
    asset.kind === 'view' && asset.viewAngle === 'triptych' && '一张横向白底三视图设定板：同一主体的正面、侧面、背面，完整展示服饰、体型和独特细节；三栏外观一致，不添加文字、额外人物或场景。',
    asset.kind === 'view' && asset.viewAngle && asset.viewAngle !== 'triptych' && `生成${({front:'正面',side:'侧面',back:'背面',face:'脸部特写',detail:'细节特写',other:'指定角度'} as const)[asset.viewAngle]}参考图；保持所属主体及造型一致。`,
  ].filter(Boolean);
  return [asset.prompt, ...details].join('\n');
}
