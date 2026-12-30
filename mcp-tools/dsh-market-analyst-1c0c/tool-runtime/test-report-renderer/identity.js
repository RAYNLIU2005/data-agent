import {marketApp} from '../profile.js';

function sanitizedLabel(label){
 if(typeof label!=='string')return '';
 const safe=label.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().replace(/\s+·\s+(?:Desktop|正式)$/u,'');
 return [...safe].slice(0,64).join('');
}

// Resolve the exact destination application and fall back to the market bot's configured name.
export function displayName(ctx,botId){
 let label;
 try{
  label=ctx.imConnector.list().find(connection=>connection.platform==='lark'&&
   (connection.satoriId===botId||`lark:${connection.appId}`===botId))?.label;
 }catch{/* The report can still render when connector metadata is unavailable. */}
 return sanitizedLabel(label)||(botId===`lark:${marketApp}`?'市场分析师 · ACE':'飞书智能体');
}
