import type { InjectionKey, Ref } from 'vue';
import type { AgentConversation, AgentState } from '../../../../../../shared/agentProject';
export type AgentContext = { state: Ref<AgentState | undefined>; busy: Ref<boolean>; command: (action: string, body?: unknown) => Promise<boolean>; focus: (id: string, canvasId?: string) => void; openShot?: (shotId: string) => void;
  switchConversation?: (conversationId: string) => Promise<void>; createConversation?: (title?: string) => Promise<AgentConversation | undefined>; renameConversation?: (conversationId: string, title: string) => Promise<void>; addReference?: (referenceId: string) => void };
export const agentContextKey: InjectionKey<AgentContext> = Symbol('project-agent');
