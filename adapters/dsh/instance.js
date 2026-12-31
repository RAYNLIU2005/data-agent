// Cordis provides a separate fiber for each plugin apply. Keep exactly one
// owner per host root and release the claim with that fiber.
const rootSymbol=Symbol.for('cordis.root');
const registrations=new WeakMap();
export function claimInstance(ctx,id){
  const root=ctx[rootSymbol]??ctx;
  const active=registrations.get(root)??new Set();
  if(active.has(id))return false;
  registrations.set(root,active);active.add(id);
  ctx.effect(()=>()=>active.delete(id));
  return true;
}
