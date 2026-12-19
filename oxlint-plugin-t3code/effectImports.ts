import type { ESTree, SourceCode } from "@oxlint/plugins";

const moduleImportCache = new WeakMap<object, Map<string, string | null>>();

function getModuleImportMap(sourceCode: SourceCode, identifier: ESTree.IdentifierReference) {
  const key = sourceCode.ast;
  const cached = moduleImportCache.get(key);
  if (cached !== undefined) return cached;
  const map = new Map<string, string | null>();
  let scope = sourceCode.getScope(identifier);
  while (scope.type !== "module" && scope.upper !== null) scope = scope.upper;
  for (const [name, variable] of scope.set) {
    let resolved: string | null = null;
    for (const def of variable.defs) {
      if (def.type !== "ImportBinding" || def.parent?.type !== "ImportDeclaration") continue;
      const source = def.parent.source.value;
      if (source !== "effect" && !source.startsWith("effect/")) continue;
      if (def.node.type === "ImportNamespaceSpecifier") {
        resolved = source.slice(source.lastIndexOf("/") + 1);
        break;
      }
      if (def.node.type === "ImportSpecifier") {
        resolved =
          def.node.imported.type === "Identifier"
            ? def.node.imported.name
            : def.node.imported.value;
        break;
      }
    }
    if (resolved !== null) map.set(name, resolved);
  }
  moduleImportCache.set(key, map);
  return map;
}

/** The Effect module an identifier was imported as, such as "Effect" for `import * as Effect from "effect/Effect"`. */
function importedEffectModule(
  sourceCode: SourceCode,
  identifier: ESTree.IdentifierReference,
): string | undefined {
  const cached = getModuleImportMap(sourceCode, identifier);
  const topLevel = cached.get(identifier.name);
  if (topLevel === undefined) return undefined;
  let scope = sourceCode.getScope(identifier);
  while (scope.type !== "module" && scope.upper !== null) {
    if (scope.set.has(identifier.name)) return undefined;
    scope = scope.upper;
  }
  return topLevel ?? undefined;
}

const matchesAllowedMember = (
  name: string,
  allowedMembers?: string | ReadonlySet<string>,
): boolean => {
  if (allowedMembers === undefined) return true;
  return typeof allowedMembers === "string" ? name === allowedMembers : allowedMembers.has(name);
};

/** The member name of `Module.member`, when `Module` is that Effect module. */
export function effectMemberName(
  sourceCode: SourceCode,
  node: ESTree.Node,
  module: string,
  allowedMembers?: string | ReadonlySet<string>,
): string | undefined {
  if (
    node.type !== "MemberExpression" ||
    node.computed ||
    node.object.type !== "Identifier" ||
    node.property.type !== "Identifier" ||
    !matchesAllowedMember(node.property.name, allowedMembers)
  ) {
    return undefined;
  }
  return importedEffectModule(sourceCode, node.object) === module ? node.property.name : undefined;
}

/** The member name of a `Module.member(...)` call, when `Module` is that Effect module. */
export function effectCallName(
  sourceCode: SourceCode,
  node: ESTree.Node,
  module: string,
  allowedMembers?: string | ReadonlySet<string>,
): string | undefined {
  return node.type === "CallExpression"
    ? effectMemberName(sourceCode, node.callee, module, allowedMembers)
    : undefined;
}

const isPipeCall = (node: ESTree.Node | null): node is ESTree.CallExpression => {
  if (node?.type !== "CallExpression") return false;
  const callee = node.callee;
  return (
    (callee.type === "Identifier" && callee.name === "pipe") ||
    (callee.type === "MemberExpression" &&
      !callee.computed &&
      callee.property.type === "Identifier" &&
      callee.property.name === "pipe")
  );
};

/** The step directly before `step` in the `.pipe(...)` or `pipe(...)` call it is an argument of. */
export function previousPipeStep(step: ESTree.Node): ESTree.Node | undefined {
  const pipe = step.parent;
  if (!isPipeCall(pipe)) return undefined;
  const index = pipe.arguments.findIndex((argument) => argument === step);
  return index > 0 ? pipe.arguments[index - 1] : undefined;
}

/** The steps that run after `node`, as a later `pipe` argument or as the receiver of `.pipe(...)`. */
export function laterPipeSteps(node: ESTree.Node): ReadonlyArray<ESTree.Node> {
  const parent = node.parent;
  if (isPipeCall(parent)) {
    const index = parent.arguments.findIndex((argument) => argument === node);
    if (index >= 0) return parent.arguments.slice(index + 1);
  }
  if (parent?.type === "MemberExpression" && parent.object === node && isPipeCall(parent.parent)) {
    return parent.parent.arguments;
  }
  return [];
}
