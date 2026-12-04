type Node = { id: string; parentId: string | null; status: string; isDemo: boolean };

export function publicCategoryIds(nodes: readonly Node[], includeDemo: boolean) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const available = new Set<string>();
  for (const node of nodes) {
    let parent: Node | undefined = node;
    const path = new Set<string>();
    while (parent && parent.status === "ACTIVE" && (includeDemo || !parent.isDemo) && !path.has(parent.id)) {
      if (!parent.parentId || available.has(parent.id)) {
        for (const id of path) available.add(id);
        available.add(parent.id);
        break;
      }
      path.add(parent.id);
      parent = byId.get(parent.parentId);
    }
  }
  return available;
}
