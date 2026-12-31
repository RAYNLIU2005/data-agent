// Project exactly the registered definitions, before ToolStep captures its declarations.
// An Agent's own contributions are exempt from DSH's inherited restrict({allow:[]}).
export function scopedView(owner, definitions, project = definition => definition) {
  const pins = new Map(definitions.map(d => [d.name, d]));
  let root;
  return {
    register() {
      throw Error('READ_ONLY_FEISHU_VIEW');
    },
    include(source) {
      if (root) throw Error('DUPLICATE_FEISHU_ROOT');
      root = source;
      return () => {
        if (root === source) root = undefined;
      };
    },
    get(name, scope) {
      const pin = pins.get(name);
      return root && scope === owner && pin && root.get(name, scope) === pin ? project(pin) : undefined;
    },
    getAll(scope) {
      return [...pins.keys()].flatMap(name => this.get(name, scope) ?? []);
    }
  };
}
