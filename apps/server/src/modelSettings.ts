import type { Express } from "express";
import { z } from "zod";
import { adapters, providerSchema, modelError, normalizeBaseUrl, type ModelStore, type ResolvedModel, type TaskType } from "./modelStore";
import { modelRequest } from "./modelText";
import { createH3Client } from "./h3Client";
export function installModelSettings(app: Express, store: ModelStore) {
  const send=(res:any,data:unknown,message="成功")=>res.json({code:200,data,message});
  const kind=(value:unknown)=>value?z.enum(["text","image","video"]).parse(value):undefined;
  app.get("/api/settings/adapters",(_req,res)=>send(res,adapters));
  app.get("/api/settings/providers",(req,res)=>{const type=kind(req.query.taskType);send(res,store.providers().filter(provider=>!type||!provider.models.length||provider.models.some(model=>model.routes.some(route=>route.taskType===type))));});
  app.post("/api/settings/providers",(req,res)=>send(res,store.saveProvider(req.body),"已保存"));
  async function draft(body:any):Promise<ResolvedModel> {
    const old=body.providerId?store.provider(body.providerId):undefined;
    const config=providerSchema.parse({...old,...body.draft,...body});
    const adapterType=z.string().parse(body.adapterType);
    const descriptor=adapters.find(adapter=>adapter.id===adapterType);
    if(!descriptor)throw modelError("ADAPTER_UNSUPPORTED","适配器未实现");
    const saved=old ? store.connection(old.id) : undefined;
    return {provider:{...config,id:old?.id||"draft",models:[],credentialConfigured:!!config.credential,credentialMasked:""},model:{id:"draft",providerId:old?.id||"draft",displayName:body.modelKey||"测试",modelKey:body.modelKey||"",enabled:true,routes:[]},route:{id:"draft",taskType:descriptor.taskType as TaskType,adapterType,params:{},enabled:true},baseUrl:normalizeBaseUrl(config.baseUrl),credential:config.credentialAction==="replace"?config.credential||"":config.credentialAction==="clear"?"":saved?.credential||"",headers:{...saved?.headers,...config.headers}};
  }
  app.post("/api/settings/providers/catalog",async(req,res,next)=>{try{
    const model=await draft(req.body);
    if(model.route.adapterType.startsWith("comfyui")){
      const data=await modelRequest(model,"object_info");const values=data.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0]||[];
      return send(res,values.map((id:string)=>({modelKey:id,displayName:id})));
    }
    if(model.route.adapterType==="local-qwen-storyboard")return send(res,[],"此服务支持手动添加模型");
    const data=await modelRequest(model,"models");send(res,(data.data||[]).map((item:any)=>({modelKey:item.id,displayName:item.id})));
  }catch(error){next(error);}});
  app.post("/api/settings/providers/probe",async(req,res,next)=>{try{
    const model=await draft(req.body);
    if(model.route.adapterType==="comfyui-h3-video"){
      const health=await createH3Client({baseUrl:model.baseUrl}).health();return send(res,{...health,endpoint:health.reachable?"passed":"failed",authentication:"not-applicable",model:health.ready?"passed":"unknown",message:health.error||"H3 工作流就绪"});
    }
    if(model.route.adapterType.startsWith("comfyui")){
      await modelRequest(model,"system_stats");return send(res,{endpoint:"passed",authentication:"not-applicable",model:"unknown",message:"ComfyUI 可访问，请添加 checkpoint 并测试生成"});
    }
    if(model.route.adapterType==="local-qwen-storyboard"){
      const response=await fetch(model.baseUrl,{signal:AbortSignal.timeout(10000),redirect:"error"});
      return send(res,{endpoint:response.status<500?"passed":"failed",authentication:"unknown",model:"unknown",message:"端点已响应；模型需要通过识别/规划验证"});
    }
    const data=await modelRequest(model,"models");
    const listed=Array.isArray(data.data)&&data.data.some((item:any)=>item.id===model.model.modelKey);
    send(res,{endpoint:"passed",authentication:"passed",model:listed?"unknown":"unknown",message:"连接与认证成功；目录不能证明生成能力，请测试具体模型",checkedAt:Date.now()});
  }catch(error){next(error);}});
  app.get("/api/settings/providers/:providerId",(req,res)=>send(res,store.provider(req.params.providerId)));
  app.put("/api/settings/providers/:providerId",(req,res)=>{const body={...req.body};delete body.models;send(res,store.saveProvider({...store.provider(req.params.providerId),...body,models:undefined},req.params.providerId),"已保存");});
  app.delete("/api/settings/providers/:providerId",(req,res)=>{store.deleteProvider(req.params.providerId);send(res,null,"已删除");});
  app.get("/api/settings/models",(req,res)=>send(res,store.models(kind(req.query.taskType)).filter(model=>req.query.enabled!=="true"||model.enabled&&model.providerEnabled&&model.routes.some(route=>route.enabled&&(!req.query.taskType||route.taskType===req.query.taskType)))));
  app.post("/api/settings/providers/:providerId/models",(req,res)=>send(res,store.addModel(req.params.providerId,req.body),"模型已添加"));
  app.put("/api/settings/models/:modelId",(req,res)=>{const model=store.models().find(model=>model.id===req.params.modelId);if(!model)throw modelError("MODEL_UNAVAILABLE","模型不存在",404);send(res,store.addModel(model.providerId,{...model,...req.body},model.id),"模型已保存");});
  app.delete("/api/settings/models/:modelId",(req,res)=>{store.deleteModel(req.params.modelId);send(res,null,"模型已删除");});
  app.get("/api/settings/model-defaults",(_req,res)=>send(res,store.defaults()));
  app.put("/api/settings/model-defaults",(req,res)=>send(res,store.saveDefaults(req.body),"默认模型已保存"));
  app.get("/api/projects/:projectId/model-defaults",(req,res)=>{const row=store.db.query("SELECT data FROM project_model_defaults WHERE projectId=?").get(req.params.projectId) as {data:string}|null;send(res,row?JSON.parse(row.data):{});});
  app.put("/api/projects/:projectId/model-defaults",(req,res)=>{if(!store.db.query("SELECT id FROM projects WHERE id=?").get(req.params.projectId))throw modelError("PROJECT_NOT_FOUND","项目不存在",404);send(res,store.saveDefaults(req.body,req.params.projectId));});
}

