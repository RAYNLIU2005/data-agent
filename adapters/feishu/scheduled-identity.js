// Fixed Feishu endpoints only. Never expose the app secret, message body or roster to the model.
export async function verifyConfirmation(context, task, appSecret, signal, send=fetch) {
  const {bot,creator,chat,tenant,root}=context;
  if (context.sqlEligibility!=='REQUIRE_VERIFIED_CONFIRMATION' ||
      !/^lark:cli_[\w-]+$/.test(bot) || !/^om_[\w-]{1,125}$/.test(task.confirmation) ||
      !/^[a-f0-9]{12}$/.test(task.confirmedDraft) || !/^oc_[\w-]+$/.test(chat) ||
      !/^ou_[\w-]+$/.test(creator)) return false;
  const limit=AbortSignal.any([signal,AbortSignal.timeout(25000)]);
  async function api(path,options) {
    const response=await send('https://open.feishu.cn/open-apis/'+path,{...options,signal:limit,redirect:'error'});
    if (!response.ok) throw Error('FEISHU_VERIFY_UNAVAILABLE');
    const result=await response.json();
    if (result.code!==0) throw Error('FEISHU_VERIFY_UNAVAILABLE');
    return result;
  }
  const {tenant_access_token:token}=await api('auth/v3/tenant_access_token/internal',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({app_id:bot.slice(5),app_secret:appSecret()})
  });
  if (!token) return false;
  const options={headers:{Authorization:'Bearer '+token}};
  const {data}=await api('im/v1/messages/'+task.confirmation+'?user_id_type=open_id',options);
  const m=data?.items?.[0];
  if (!m || m.message_id!==task.confirmation || m.deleted || m.updated || m.chat_id!==chat ||
      m.sender?.sender_type!=='user' || m.sender.id!==creator || m.sender.tenant_key!==tenant ||
      m.msg_type!=='text' || (root && m.root_id!==root)) return false;
  let text=JSON.parse(m.body.content).text;
  for (const mention of m.mentions??[]) if (mention.key) text=text.replaceAll(mention.key,'');
  if (/^确认\s*#?([a-f0-9]{12})$/u.exec(text.trim())?.[1]!==task.confirmedDraft) return false;
  if (!root) return true;
  let cursor='';
  for (let page=0;page<100;page++) {
    const query=new URLSearchParams({member_id_type:'open_id',page_size:'100'});
    if (cursor) query.set('page_token',cursor);
    const {data:members}=await api('im/v1/chats/'+chat+'/members?'+query,options);
    if (members?.items?.some(x=>x.member_id===creator && (!x.tenant_key || x.tenant_key===tenant))) return true;
    if (!members?.has_more || !members.page_token) return false;
    cursor=members.page_token;
  }
  return false;
}
