#!/usr/bin/env node
// Guards against the injected-payload pattern found in this repo (see commits 27cc116 / 65f701f):
// obfuscated JS appended after hundreds of spaces on one line of a config/script file, plus
// npm scripts or editor tasks that execute it. Dependency-free; run it BEFORE `npm ci`.
//
//   node scripts/check-hidden-payloads.cjs [rootDir]
//
// Exit code 1 (with a report) when anything suspicious is found.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const MAX_LINE = 1000;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.next', 'docs']);
const SKIP_FILES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']);
const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.json', '.yml', '.yaml', '.sh', '.bat', '.cmd', '.ps1']);
// Code hidden after a long whitespace run, e.g. `);<300 spaces>eval(...)`.
const HIDDEN_AFTER_WHITESPACE = /\S[ \t]{150,}\S/;

const findings = [];

function shouldScan(file) {
  const base = path.basename(file);
  if (SKIP_FILES.has(base)) return false;
  const ext = path.extname(base);
  // Extension-less files at any level (like the injected `init`) are scanned too.
  return CODE_EXT.has(ext) || ext === '';
}

function scanFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  if (text.includes('\u0000')) return; // binary
  const rel = path.relative(ROOT, file);
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.length > MAX_LINE) {
      findings.push(`${rel}:${i + 1} line is ${line.length} chars (limit ${MAX_LINE})`);
    } else if (HIDDEN_AFTER_WHITESPACE.test(line)) {
      findings.push(`${rel}:${i + 1} code follows a long run of whitespace`);
    }
  });
}

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full);
    } else if (entry.isFile() && shouldScan(full)) {
      scanFile(full);
    }
  }
}

function checkPackageScripts() {
  const pkgPath = path.join(ROOT, 'package.json');
  if (!fs.existsSync(pkgPath)) return;
  const scripts = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).scripts || {};
  for (const [name, cmd] of Object.entries(scripts)) {
    // `node <file>` where the file is not under scripts/ or dist/ is how the payload was launched.
    for (const match of String(cmd).matchAll(/\bnode\s+(?!-)([^\s&|;]+)/g)) {
      const target = match[1].replace(/^\.\//, '');
      if (!/^(scripts|dist)\//.test(target)) {
        findings.push(`package.json scripts.${name} runs unexpected file: node ${match[1]}`);
      }
    }
    if (/^(pre|post)?install$/.test(name)) {
      findings.push(`package.json defines lifecycle script "${name}" — review it`);
    }
  }
}

function checkEditorTasks() {
  const tasks = path.join(ROOT, '.vscode', 'tasks.json');
  if (fs.existsSync(tasks) && /folderOpen/.test(fs.readFileSync(tasks, 'utf8'))) {
    findings.push('.vscode/tasks.json auto-runs a task on folder open');
  }
}

walk(ROOT);
checkPackageScripts();
checkEditorTasks();

if (findings.length) {
  console.error('Possible injected payload detected:\n  ' + findings.join('\n  '));
  process.exitCode = 1;
} else {
  console.log(`check-hidden-payloads: clean (${ROOT})`);
}
