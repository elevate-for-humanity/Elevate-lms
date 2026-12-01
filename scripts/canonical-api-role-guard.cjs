'use strict';

const ts = require('typescript');

const member = (node, object, key) => node && ts.isPropertyAccessExpression(node) &&
  !node.questionDotToken && ts.isIdentifier(node.expression) &&
  node.expression.text === object && node.name.text === key;

/** Prove an awaited canonical role check dominates every identity write. */
function hasCanonicalRoleGuardBeforeWrites(source) {
  const file = ts.createSourceFile('route.ts', source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) return false;
  const imported = new Set();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== '@/lib/admin/guards' || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements) {
      if (!binding.isTypeOnly && (binding.propertyName || binding.name).text === 'apiRequireRoles') imported.add(binding.name.text);
    }
  }
  if (!imported.size) return false;
  const writes = [];
  function collect(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        ['insert', 'upsert'].includes(node.expression.name.text)) writes.push(node);
    ts.forEachChild(node, collect);
  }
  collect(file);
  const sensitive = node => ts.isCallExpression(node) && (
    ts.isPropertyAccessExpression(node.expression) && ['select', 'insert', 'upsert', 'update', 'delete'].includes(node.expression.name.text) ||
    ts.isIdentifier(node.expression) && ['requireAdminClient', 'createAdminClient'].includes(node.expression.text));
  function unguardedInitialization(node) {
    if (ts.isFunctionLike(node)) {
      // Defaults execute before a handler can enter its guarded body.
      return node.parameters?.some(parameter => parameter.initializer && unguardedInitialization(parameter.initializer)) || false;
    }
    return sensitive(node) || ts.forEachChild(node, unguardedInitialization) === true;
  }
  if (file.statements.some(unguardedInitialization)) return false;
  function hasSensitiveBefore(node, position) {
    if (node.getStart(file) >= position) return false;
    if (ts.isFunctionLike(node)) return false;
    return sensitive(node) || ts.forEachChild(node, child => hasSensitiveBefore(child, position)) === true;
  }
  function guardedIn(block, write) {
    const statements = block.statements;
    for (let index = 0; index < statements.length - 1; index++) {
      const statement = statements[index];
      if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const) ||
          statement.declarationList.declarations.length !== 1) continue;
      const declaration = statement.declarationList.declarations[0];
      const value = declaration.initializer;
      if (!ts.isIdentifier(declaration.name) || !value || !ts.isAwaitExpression(value) || !ts.isCallExpression(value.expression)) continue;
      const call = value.expression;
      if (!ts.isIdentifier(call.expression) || !imported.has(call.expression.text) || call.questionDotToken ||
          call.arguments.length < 2 || !ts.isArrayLiteralExpression(call.arguments[1]) ||
          !call.arguments[1].elements.length || !call.arguments[1].elements.every(ts.isStringLiteral)) continue;
      // A same-named parameter/local function must not impersonate the import.
      let scope = block;
      while (scope && !ts.isFunctionLike(scope)) scope = scope.parent;
      let shadowed = false;
      function bindings(node) {
        if ((ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) &&
            node.name && ts.isIdentifier(node.name) && node.name.text === call.expression.text) shadowed = true;
        if (node !== scope && ts.isFunctionLike(node)) return;
        ts.forEachChild(node, bindings);
      }
      if (scope) bindings(scope);
      if (shadowed) continue;
      const denial = statements[index + 1];
      const name = declaration.name.text;
      if (!ts.isIfStatement(denial) || !member(denial.expression, name, 'error') || denial.elseStatement) continue;
      const branch = ts.isBlock(denial.thenStatement) && denial.thenStatement.statements.length === 1
        ? denial.thenStatement.statements[0] : denial.thenStatement;
      if (!ts.isReturnStatement(branch) || !member(branch.expression, name, 'error')) continue;
      if (write.getStart(file) <= denial.end) continue;
      if (statements.slice(0, index).some(node => hasSensitiveBefore(node, statement.getStart(file)))) continue;
      return true;
    }
    return false;
  }
  return writes.length > 0 && writes.every(write => {
    for (let node = write.parent; node && !ts.isFunctionLike(node); node = node.parent) {
      if (ts.isBlock(node) && guardedIn(node, write)) return true;
    }
    return false;
  });
}

module.exports = { hasCanonicalRoleGuardBeforeWrites };
