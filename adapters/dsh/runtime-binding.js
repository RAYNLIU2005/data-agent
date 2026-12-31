// Shared only by the trusted Host and the agent-scoped plugin in the same desktop process.
let active;
export function bind(f) {
  active = f;
  return () => {
    if (active === f) active = undefined;
  };
}
export function invoke(name, args, exec) {
  if (!active || !exec.agent || !exec.toolStep || exec.parent) throw Error('NO_VERIFIED_FEISHU_TURN');
  return active(name, args, exec);
}
