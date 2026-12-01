#!/usr/bin/env node
/** Static runtime import graph from src/main.tsx; not proof of working UI. */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const rootIndex = args.indexOf("--root");
if (rootIndex !== -1 && !args[rootIndex + 1]) throw new Error("--root requires a path");
const root = rootIndex < 0 ? defaultRoot : path.resolve(args[rootIndex + 1]);
const src = path.join(root, "src");
const entry = path.join(src, "main.tsx");
if (!fs.existsSync(entry)) throw new Error(`missing entry: ${entry}`);

const sourceFile = (file) => /\.(?:ts|tsx)$/.test(file) && !/\.(?:test|spec|d)\.(?:ts|tsx)$/.test(file);
function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const name = path.join(dir, item.name);
    return item.isDirectory() ? filesUnder(name) : item.isFile() && sourceFile(name) ? [name] : [];
  });
}
const configPath = ts.findConfigFile(root, ts.sys.fileExists, "tsconfig.json");
const config = configPath ? ts.readConfigFile(configPath, ts.sys.readFile) : { config: {} };
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const options = { ...parsed.options, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext };

function isRuntimeImport(node) {
  const clause = node.importClause;
  if (!clause) return true;
  if (clause.isTypeOnly) return false;
  if (clause.name || !clause.namedBindings || ts.isNamespaceImport(clause.namedBindings)) return true;
  return clause.namedBindings.elements.some((item) => !item.isTypeOnly);
}
function isRuntimeExport(node) {
  if (node.isTypeOnly) return false;
  if (!node.exportClause || ts.isNamespaceExport(node.exportClause)) return true;
  return node.exportClause.elements.some((item) => !item.isTypeOnly);
}
function imports(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && isRuntimeImport(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      found.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && isRuntimeExport(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      found.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
      found.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
const seen = new Set();
const missing = new Set();
const queue = [entry];
while (queue.length) {
  const file = queue.pop();
  if (seen.has(file)) continue;
  seen.add(file);
  for (const specifier of imports(file)) {
    const resolved = ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule?.resolvedFileName;
    if (!resolved) {
      if (specifier.startsWith(".") && !/\.(?:css|scss|svg|png|jpe?g|webp)$/.test(specifier)) {
        missing.add(`${path.relative(root, file)} → ${specifier}`);
      }
      continue;
    }
    const target = path.resolve(resolved);
    if (target.startsWith(src + path.sep) && sourceFile(target)) queue.push(target);
  }
}
if (missing.size) throw new Error(`unresolved local imports:\n${[...missing].sort().join("\n")}`);
const modules = filesUnder(path.join(src, "lib")).sort();
const unreachable = modules.filter((file) => !seen.has(file)).map((file) => path.relative(src, file).split(path.sep).join("/"));
const result = { entry: "src/main.tsx", libraryModules: modules.length, reachable: modules.length - unreachable.length, unreachable: unreachable.length, unconnected: unreachable };
if (args.includes("--json")) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`src/lib: ${result.libraryModules} модулей; из main.tsx достижимы по импортам ${result.reachable}; не достижимы ${result.unreachable}`);
  console.log("Это статический граф, не проверка видимости, работающего кода или готовности продукта.");
  if (args.includes("--list")) console.log(unreachable.join("\n"));
}
