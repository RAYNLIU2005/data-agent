// Mounted exclusively inside the private method-review preset, including resumed children.
export const name='manufacturing-analyst-peer-no-tools',inject=['tools'];
export function apply(ctx){ctx.tools.restrict({allow:[]});ctx.tools.guard(exec=>exec.agent?.session?.id?.startsWith('manufacturing-analyst-method-peer-')?'Warehouse method reviewers cannot use tools.':undefined);ctx.on('agent/pre-step',({agent},next)=>ctx.tools.getAll(agent).length?{kind:'reject'}:next(),{prepend:true})}
