import {publishReport} from './report.js';
import {displayName} from './identity.js';
export const name='shared-feishu-report',inject=['im','imConnector'];
export async function publishBound(ctx,a,io,expectedBot,chartPolicy){
 const ref=a.trigger?.chat;
 if(!ref||!ref.bot?.startsWith('lark:')||ref.bot!==expectedBot||ref.key!==io.chat)return {status:'unbound',pages:0,confirmed:0};
 // Consumer contexts inject im, not the lower-level Satori bot registry.
 // im.bot is the host's public resolver for an already-bound destination.
 let bot;try{bot=ctx.im.bot(io.chat)}catch{ /* io remains scoped to this exact chat */ }
 if(bot&&bot.id!==expectedBot)return {status:'unbound',pages:0,confirmed:0};
 let label='飞书智能体';try{label=displayName(ctx,expectedBot)}catch{/* Cosmetic metadata cannot suppress a reply. */}
 const receipt=await publishReport(a,io,bot,undefined,label,chartPolicy);
 return {...receipt,adapter:bot?'bound':'text-only'};
}
const owners=new WeakSet();
export function apply(ctx){
 const root=ctx[Symbol.for('cordis.root')]??ctx;
 if(owners.has(root))return;
 ctx.effect(()=>{
  const dispose=ctx.im.outputs.register({id:name,begin(_a,io){return {update(){},end:async a=>{await publishBound(ctx,a,io,a.trigger?.chat?.bot)}}}});
  owners.add(root);
  return async()=>{try{await dispose();}finally{owners.delete(root);}};
 });
}

