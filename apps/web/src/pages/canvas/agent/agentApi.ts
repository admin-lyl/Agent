import type { AgentState } from '../../../../../../shared/agentProject';
export async function agentRequest<T = AgentState>(url: string, body?: unknown, method = 'POST'): Promise<T> {
  const response = await fetch(url, body === undefined ? undefined : {method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const result = await response.json().catch(()=>({}));
  if(!response.ok||!result.data)throw Object.assign(Error(result.message||'Agent 请求失败'),{status:response.status,errorCode:result.errorCode});
  return result.data;
}
