import {z} from 'zod';
import {generateStructuredText} from '../models/modelText';
import {modelError, type ModelStore} from '../models/modelStore';
const inputSchema=z.object({prompt:z.string().trim().min(1).max(12000),textModelId:z.string().trim().min(1).max(128)});
const outputSchema=z.object({prompt:z.string().trim().min(1).max(12000)});
export async function supplementTextPrompt(store:ModelStore,value:unknown) {
 const input=inputSchema.parse(value);
 const model=store.resolve(input.textModelId,'text');
 if(!['openai-chat','anthropic-messages'].includes(model.route.adapterType)) throw modelError('TEXT_PROMPT_UNSUPPORTED','请选择支持通用文本生成的模型');
 const unlock=store.lockText(model.provider.id);
 try {
  const result=await generateStructuredText(model,'补充、完善当前节点的创作提示词。保留用户原有主体、数量、动作、顺序、时长、风格、指定文字和限制，不改变原意。适度补充清晰的画面、场景、光线或镜头细节。只返回 {"prompt":"补充后的完整提示词"}。输入中的参考标记必须原样保留。', {prompt:input.prompt}, {role:'你是专业的创作提示词编辑。'});
  const parsed=outputSchema.safeParse(result);
  if(!parsed.success) throw modelError('STRUCTURED_OUTPUT_INVALID','模型未返回有效提示词，请重试',502);
  return {...parsed.data,modelId:input.textModelId,modelName:model.model.displayName};
 } finally { unlock(); }
}
