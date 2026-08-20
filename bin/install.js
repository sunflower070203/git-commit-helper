#!/usr/bin/env node
// Installs the git-commit-helper skill into agent skill directories.
// Usage: npx git-commit-helper-skill [codex|claude]  (default: codex)
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const SKILL_SRC = path.join(__dirname, '..', 'git-commit-helper');

const TARGETS = {
  codex: path.join(os.homedir(), '.codex', 'skills'),
  claude: path.join(os.homedir(), '.claude', 'skills'),
};

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

const args = process.argv.slice(2).map((a) => a.replace(/^--?/, '').toLowerCase());
const agents = args.length ? args : ['codex'];

const unknown = agents.filter((a) => !TARGETS[a]);
if (unknown.length) {
  console.error(`Unknown agent(s): ${unknown.join(', ')}. Supported: ${Object.keys(TARGETS).join(', ')}`);
  process.exit(1);
}

for (const agent of agents) {
  const dest = path.join(TARGETS[agent], 'git-commit-helper');
  copyDir(SKILL_SRC, dest);
  console.log(`Installed git-commit-helper skill -> ${dest}`);
}

console.log('\nRestart your agent session, then say "帮我提交代码" (or "commit my changes") to use it.');
