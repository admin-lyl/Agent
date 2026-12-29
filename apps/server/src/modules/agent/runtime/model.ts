import {z} from 'zod';
import type {TextImage} from '../../assets/creationAttachments';
import {modelError, type ResolvedModel} from '../../models/modelStore';
import {modelRequest, siliconFlowThinkingParams} from '../../models/modelText';
import {textModelSupportsImages} from '@h3-video/shared/creationAttachments';

export type AgentModelTool = { name: string; description: string; parameters: Record<string, unknown> };
export type AgentModelCall = { id: string; name: string; input: unknown };
export type AgentModelTurn = { text: string; calls: AgentModelCall[] };
export type AgentToolReply = { id: string; name: string; content: string; failed: boolean };
const callId = z.string().min(1).max(200).regex(/^[^\x00-\x1f]+$/);
const openAiCalls = z.array(z.object({
    id: callId, type: z.literal('function'),
    function: z.object({name: z.string().min(1).max(128), arguments: z.string().max(128 * 1024)})
})).max(8);
const anthropicCalls = z.array(z.object({
    type: z.literal('tool_use'), id: callId,
    name: z.string().min(1).max(128), input: z.unknown()
})).max(8);

/** Keep provider-native assistant blocks (including reasoning signatures) for subsequent rounds. */
export function createAgentModelSession(model: ResolvedModel, options: {
    system: string; input: unknown; images?: TextImage[]; tools: AgentModelTool[];
}) {
    const anthropic = model.route.adapterType === 'anthropic-messages';
    if (!anthropic && model.route.adapterType !== 'openai-chat') throw modelError('ADAPTER_UNSUPPORTED', 'Agent 工具循环需要支持对话的文本接口');
    const images = options.images || [];
    if (images.length && !textModelSupportsImages({
        ...model.model,
        routes: [model.route]
    })) throw modelError('VISION_UNSUPPORTED', '当前 Agent 文本模型不支持识图');
    const wireNames = new Map(options.tools.map(tool => [tool.name.replaceAll('.', '_'), tool.name]));
    if (wireNames.size !== options.tools.length) throw modelError('AGENT_TOOL_INVALID', '工具接口名称冲突');
    const inputText = JSON.stringify(options.input);
    const userContent = images.length ? [{type: 'text', text: inputText}, ...images.map(image => anthropic
        ? {type: 'image', source: {type: 'base64', media_type: image.mimeType, data: image.data}}
        : {type: 'image_url', image_url: {url: `data:${image.mimeType};base64,${image.data}`}})] : inputText;
    const messages: Record<string, any>[] = [...(anthropic ? [] : [{
        role: 'system',
        content: options.system
    }]), {role: 'user', content: userContent}];
    const tools = options.tools.map(tool => {
        const {$schema: _, ...parameters} = tool.parameters;
        const definition = {name: tool.name.replaceAll('.', '_'), description: tool.description};
        return anthropic ? {...definition, input_schema: parameters} : {
            type: 'function',
            function: {...definition, parameters}
        };
    });

    function user(content: any[]) {
        const last = messages.at(-1);
        if (anthropic && last?.role === 'user') {
            last.content = [...(Array.isArray(last.content) ? last.content : [{
                type: 'text',
                text: last.content
            }]), ...content];
        } else messages.push({role: 'user', content});
    }

    return {
        contextBytes: () => Buffer.byteLength(JSON.stringify(messages, (key, value) =>
            key === 'image_url' || value?.type === 'image' ? '[image pixels]' : value)) + (anthropic ? Buffer.byteLength(options.system) : 0),
        async complete(request: { signal: AbortSignal; timeoutMs: number }): Promise<AgentModelTurn> {
            const settings = model.route.params;
            const params = {
                model: model.model.modelKey, stream: false, messages, tools,
                ...(settings.temperature !== undefined ? {temperature: settings.temperature} : {})
            };
            let result: Record<string, any>;
            try {
                result = await modelRequest(model, anthropic ? 'messages' : 'chat/completions', anthropic
                        ? {
                            ...params,
                            system: options.system,
                            max_tokens: Number(settings.maxTokens) || 4096,
                            tool_choice: {type: 'auto'}
                        }
                        : {
                            ...params,
                            tool_choice: 'auto', ...siliconFlowThinkingParams(model), ...(settings.maxTokens ? {max_tokens: settings.maxTokens} : {})
                        },
                    {...request, operation: 'text'});
            } catch (error) {
                const failure = error as { errorCode?: string; status?: number; message?: string };
                if (failure.errorCode === 'PROVIDER_ERROR' && [400, 404, 422].includes(failure.status || 0)
                    && /tools?|function.call/i.test(failure.message || '') && /unsupported|not support|not allowed|unknown (?:field|parameter)|不支持/i.test(failure.message || '')) {
                    throw modelError('AGENT_TOOLS_UNSUPPORTED', '所选文本模型或接口不支持工具调用，请在 Agent 设置中更换支持工具调用的模型', 400);
                }
                throw error;
            }
            try {
                let text: string, calls: AgentModelCall[], assistant: Record<string, unknown>;
                if (anthropic) {
                    if (result.stop_reason === 'max_tokens') throw modelError('AGENT_RESPONSE_INCOMPLETE', '模型回复达到输出上限，请增加模型输出 token 上限或精简工程', 502);
                    if (!Array.isArray(result.content)) throw Error('Missing content');
                    const raw = anthropicCalls.parse(result.content.filter((block: any) => block?.type === 'tool_use'));
                    text = result.content.filter((block: any) => block?.type === 'text').map((block: any) => z.string().parse(block.text)).join('');
                    calls = raw.map(call => ({
                        id: call.id,
                        name: wireNames.get(call.name) || call.name,
                        input: call.input
                    }));
                    assistant = {role: 'assistant', content: result.content};
                    if (calls.length && result.stop_reason && result.stop_reason !== 'tool_use') throw Error('Incomplete tool response');
                } else {
                    const choice = result.choices?.[0], message = choice?.message;
                    if (choice?.finish_reason === 'length') throw modelError('AGENT_RESPONSE_INCOMPLETE', '模型回复达到输出上限，请增加模型输出 token 上限或精简工程', 502);
                    if (choice?.finish_reason === 'content_filter' || message?.refusal) throw modelError('AGENT_MODEL_REFUSAL', '模型未能处理本次请求，请调整需求后重试', 502);
                    if (!message || typeof message !== 'object') throw Error('Missing message');
                    const raw = openAiCalls.parse(message.tool_calls ?? []);
                    text = typeof message.content === 'string' ? message.content : Array.isArray(message.content)
                        ? message.content.map((part: any) => z.string().parse(part.text)).join('') : '';
                    calls = raw.map(call => {
                        let input: unknown;
                        try {
                            input = JSON.parse(call.function.arguments);
                        } catch {
                            input = call.function.arguments;
                        }
                        return {id: call.id, name: wireNames.get(call.function.name) || call.function.name, input};
                    });
                    assistant = {
                        role: 'assistant', content: text || null, ...(raw.length ? {tool_calls: raw} : {}),
                        ...(typeof message.reasoning_content === 'string' ? {reasoning_content: message.reasoning_content} : {})
                    };
                    if (calls.length && choice.finish_reason && choice.finish_reason !== 'tool_calls') throw Error('Incomplete tool response');
                }
                if (new Set(calls.map(call => call.id)).size !== calls.length || Buffer.byteLength(text) > 512 * 1024) throw Error('Invalid response size or duplicate call id');
                messages.push(assistant);
                return {text, calls};
            } catch (error) {
                if ((error as { errorCode?: string })?.errorCode) throw error;
                throw modelError('AGENT_TOOL_PROTOCOL_INVALID', '模型返回的工具调用格式无效，本轮没有执行这些调用', 502);
            }
        },
        returnTools(replies: AgentToolReply[]) {
            if (anthropic) user(replies.map(reply => ({
                type: 'tool_result',
                tool_use_id: reply.id,
                content: reply.content,
                is_error: reply.failed
            })));
            else for (const reply of replies) messages.push({
                role: 'tool',
                tool_call_id: reply.id,
                content: reply.content
            });
        },
        correct: (text: string) => user([{type: 'text', text}]),
    };
}
