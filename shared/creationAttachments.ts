export type CreationAttachment = { id: string; name: string; kind: 'image' | 'text'; mimeType: string; size: number };
export type AttachmentSelection = { attachmentIds?: string[]; useAttachmentImages?: boolean };
export const attachmentLimits = { count: 10, imageBytes: 20 * 1024 * 1024, textBytes: 400_000 };
export const attachmentAccept = '.jpg,.jpeg,.png,.webp,.txt,.md,.json';
export function isTextAttachment(name: string) { return /\.(txt|md|json)$/i.test(name); }
export function attachmentFileError(name: string, size: number) {
  const extension = name.split('.').at(-1)?.toLowerCase();
  if (!['jpg', 'jpeg', 'png', 'webp', 'txt', 'md', 'json'].includes(extension || '')) return '支持 JPG、PNG、WebP 图片和 TXT、MD、JSON 文本';
  if (!size) return '不能添加空文件';
  const text = isTextAttachment(name);
  if (size > (text ? attachmentLimits.textBytes : attachmentLimits.imageBytes)) return text ? '文本附件不能超过 400 KB' : '图片附件不能超过 20 MB';
  return '';
}
export function textModelSupportsImages(model?: { modelKey: string; routes: Array<{ taskType: string; enabled: boolean; adapterType: string; params: Record<string, unknown> }> }) {
  const route = model?.routes.find(item => item.enabled && item.taskType === 'text');
  if (!route || !['openai-chat', 'anthropic-messages'].includes(route.adapterType)) return false;
  if (typeof route.params.vision === 'boolean') return route.params.vision;
  return /(?:^|\/)(?:gpt-4o|gpt-4\.[15]|gpt-4-turbo|gpt-5|claude-(?:3|sonnet-4|opus-4|haiku-4)|gemini-)/i.test(model!.modelKey)
    || /(?:qwen[^/]*-vl|qwen[^/]*vl-|deepseek-vl)/i.test(model!.modelKey);
}
