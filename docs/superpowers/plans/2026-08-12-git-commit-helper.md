# git-commit-helper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and install a `git-commit-helper` skill that analyzes git changes, generates a Conventional Commits message, confirms with the user, then commits.

**Architecture:** A Codex skill (`SKILL.md`) wraps a PowerShell helper script. The script has two modes: `analyze` (fixed-format change summary) and `commit` (stage confirmed paths and run `git commit -F`). The model only generates the message and confirms scope; all fragile git mechanics live in the script so weaker agents behave consistently.

**Tech Stack:** PowerShell 5.1+, git CLI. Tests are a dependency-free PowerShell harness that builds throwaway git repos in `%TEMP%`.

---

## File Structure

```
net-optimizer/                      # workspace repo
├── docs/
│   ├── superpowers/specs/2026-08-12-git-commit-helper-design.md   (already committed)
│   └── superpowers/plans/2026-08-12-git-commit-helper.md          (this plan)
└── git-commit-helper/              # skill source (developed here, installed by copy)
    ├── SKILL.md                    # model-facing instructions + Conventional Commits decision tree
    ├── scripts/
    │   └── git-commit-helper.ps1   # analyze / commit modes
    └── tests/
        ├── fixtures/
        │   └── expected-msg.txt    # UTF-8 fixture with quotes/emoji/Chinese/multiline
        └── run-tests.ps1           # test harness, exit 0 on all pass
```

Install target (outside workspace, requires escalation at execution time):
`C:\Users\Sunny\.codex\skills\git-commit-helper\`

---

## Task 1: Test harness + failing analyze tests

**Files:**
- Create: `git-commit-helper/tests/run-tests.ps1`
- Create: `git-commit-helper/tests/fixtures/expected-msg.txt`

The script under test does not exist yet; tests must FAIL (script not found) before implementation.

- [ ] **Step 1: Write the test harness**

Create `git-commit-helper/tests/run-tests.ps1`:

```powershell
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$script:helper = Join-Path $PSScriptRoot '..\scripts\git-commit-helper.ps1'
$script:passed = 0
$script:failed = 0

function New-TestRepo {
    $dir = Join-Path ([IO.Path]::GetTempPath()) ('gch-test-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $dir | Out-Null
    Push-Location $dir
    git init -q
    git config user.name 'Test User'
    git config user.email 'test@example.com'
    return $dir
}

function Close-TestRepo {
    param([string]$Dir)
    Pop-Location
    Remove-Item -LiteralPath $Dir -Recurse -Force
}

function Write-FileUtf8 {
    param([string]$Path, [string]$Content)
    [IO.File]::WriteAllText($Path, $Content, (New-Object System.Text.UTF8Encoding($false)))
}

function Assert-Contains {
    param([string]$Haystack, [string]$Needle, [string]$Case)
    if ($Haystack.Contains($Needle)) {
        Write-Host ('PASS: ' + $Case) -ForegroundColor Green
        $script:passed++
    } else {
        Write-Host ('FAIL: ' + $Case) -ForegroundColor Red
        Write-Host ('  expected to contain: ' + $Needle)
        Write-Host '  actual:'
        Write-Host $Haystack
        $script:failed++
    }
}

function Assert-Equal {
    param([string]$Actual, [string]$Expected, [string]$Case)
    if ($Actual -eq $Expected) {
        Write-Host ('PASS: ' + $Case) -ForegroundColor Green
        $script:passed++
    } else {
        Write-Host ('FAIL: ' + $Case) -ForegroundColor Red
        Write-Host ('  expected: [' + $Expected + ']')
        Write-Host ('  actual:   [' + $Actual + ']')
        $script:failed++
    }
}

function Assert-ExitCode {
    param([int]$Actual, [int]$Expected, [string]$Case)
    if ($Actual -eq $Expected) {
        Write-Host ('PASS: ' + $Case) -ForegroundColor Green
        $script:passed++
    } else {
        Write-Host ('FAIL: ' + $Case) -ForegroundColor Red
        Write-Host ('  expected exit code ' + $Expected + ', got ' + $Actual)
        $script:failed++
    }
}

function Test-EmptyRepo {
    $dir = New-TestRepo
    try {
        $out = & $script:helper analyze 2>&1
        $code = $LASTEXITCODE
        $text = $out -join "`n"
        Assert-ExitCode $code 0 'empty repo: exit 0'
        Assert-Contains $text '[git-commit-helper] total: 0 files' 'empty repo: total 0 files'
        Assert-Contains $text '[git-commit-helper] initial-commit: yes' 'empty repo: initial-commit yes'
        Assert-Contains $text '[git-commit-helper] merge-in-progress: no' 'empty repo: merge flag no'
    } finally { Close-TestRepo $dir }
}

function Test-MixedChanges {
    $dir = New-TestRepo
    try {
        Write-FileUtf8 (Join-Path $dir 'base.txt') 'one'
        & git add base.txt
        & git commit -q -m 'chore: init'
        Write-FileUtf8 (Join-Path $dir 'base.txt') 'one changed'
        Write-FileUtf8 (Join-Path $dir 'staged.txt') 'two'
        & git add staged.txt
        Write-FileUtf8 (Join-Path $dir 'new.txt') 'three'
        $out = & $script:helper analyze 2>&1
        $code = $LASTEXITCODE
        $text = $out -join "`n"
        Assert-ExitCode $code 0 'mixed changes: exit 0'
        Assert-Contains $text 'A  staged.txt' 'mixed changes: staged add listed'
        Assert-Contains $text 'M base.txt' 'mixed changes: unstaged modify listed'
        Assert-Contains $text '?? new.txt' 'mixed changes: untracked listed'
        Assert-Contains $text 'total: 3 files' 'mixed changes: total 3 files'
    } finally { Close-TestRepo $dir }
}

function Test-InitialCommit {
    $dir = New-TestRepo
    try {
        Write-FileUtf8 (Join-Path $dir 'a.txt') 'x'
        & git add a.txt
        $out = & $script:helper analyze 2>&1
        $text = $out -join "`n"
        Assert-Contains $text '[git-commit-helper] initial-commit: yes' 'initial commit: detected'
        Assert-Contains $text 'A  a.txt' 'initial commit: staged file listed'
    } finally { Close-TestRepo $dir }
}

function Test-MergeInProgress {
    $dir = New-TestRepo
    try {
        $main = (& git symbolic-ref --short HEAD).Trim()
        Write-FileUtf8 (Join-Path $dir 'f.txt') 'base'
        & git add f.txt
        & git commit -q -m 'chore: base'
        & git checkout -q -b side
        Write-FileUtf8 (Join-Path $dir 'f.txt') 'side'
        & git commit -q -am 'chore: side'
        & git checkout -q $main
        Write-FileUtf8 (Join-Path $dir 'f.txt') 'master'
        & git commit -q -am 'chore: master'
        & git merge side 2>&1 | Out-Null
        $out = & $script:helper analyze 2>&1
        $text = $out -join "`n"
        Assert-Contains $text '[git-commit-helper] merge-in-progress: yes' 'merge in progress: flag detected'
    } finally { Close-TestRepo $dir }
}

Test-EmptyRepo
Test-MixedChanges
Test-InitialCommit
Test-MergeInProgress

Write-Host ''
Write-Host ('RESULT: ' + $script:passed + ' passed, ' + $script:failed + ' failed')
if ($script:failed -gt 0) { exit 1 } else { exit 0 }
```

Create `git-commit-helper/tests/fixtures/expected-msg.txt` (UTF-8, no BOM):

```text
feat: add "quoted" feature 😀

Body with 中文 and multiple lines
Second line
```

- [ ] **Step 2: Run tests and verify they FAIL**

Run: `powershell -NoProfile -ExecutionPolicy Bypass -File git-commit-helper\tests\run-tests.ps1`

Expected: FAILs for every test because `git-commit-helper/scripts/git-commit-helper.ps1` does not exist ("The term '...git-commit-helper.ps1' is not recognized...").

- [ ] **Step 3: Commit**

```powershell
git add docs/superpowers/plans/2026-08-12-git-commit-helper.md git-commit-helper/tests
git commit -m "docs: add git-commit-helper implementation plan and failing tests"
```

Expected: commit succeeds.

---

## Task 2: Implement analyze mode

**Files:**
- Create: `git-commit-helper/scripts/git-commit-helper.ps1`

- [ ] **Step 1: Write the analyze implementation**

Create `git-commit-helper/scripts/git-commit-helper.ps1`:

```powershell
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('analyze')]
    [string]$Mode
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Continue'

function Write-Err {
    param([string]$Text)
    [Console]::Error.WriteLine($Text)
}

function Get-NumStatMap {
    param([string[]]$DiffArgs)
    $map = @{}
    $lines = & git diff --numstat @DiffArgs 2>$null
    if ($LASTEXITCODE -ne 0) { return $map }
    foreach ($line in $lines) {
        $parts = $line -split "`t"
        if ($parts.Count -ge 3) {
            $map[$parts[2]] = @{ Add = $parts[0]; Del = $parts[1] }
        }
    }
    return $map
}

function Format-Stat {
    param($Stat)
    if ($null -eq $Stat -or $Stat.Add -eq '-') { return '' }
    return (' (+' + $Stat.Add + '/-' + $Stat.Del + ')')
}

try {
    $gitDir = (& git rev-parse --git-dir 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { Write-Err $gitDir; exit 1 }
    $branch = (& git branch --show-current).Trim()
    if ([string]::IsNullOrWhiteSpace($branch)) { $branch = '(detached)' }
    & git rev-parse -q --verify HEAD > $null 2>&1
    $initialCommit = if ($LASTEXITCODE -ne 0) { 'yes' } else { 'no' }
    $mergeInProgress = if (Test-Path -LiteralPath (Join-Path $gitDir 'MERGE_HEAD')) { 'yes' } else { 'no' }

    $cachedStat = Get-NumStatMap @('--cached')
    $workStat = Get-NumStatMap @()

    $staged = New-Object System.Collections.Generic.List[string]
    $unstaged = New-Object System.Collections.Generic.List[string]
    $untracked = New-Object System.Collections.Generic.List[string]

    $totalAdd = 0
    $totalDel = 0
    foreach ($s in @($cachedStat.Values) + @($workStat.Values)) {
        if ($s.Add -ne '-') {
            $totalAdd += [int]$s.Add
            $totalDel += [int]$s.Del
        }
    }

    $lines = & git status --porcelain=v1
    $totalFiles = 0
    foreach ($raw in $lines) {
        if ($raw.Length -lt 3) { continue }
        $xy = $raw.Substring(0, 2)
        $path = $raw.Substring(3)
        $totalFiles++
        $lookup = $path
        if ($path -match ' -> ') { $lookup = ($path -split ' -> ')[-1] }
        $stat = $null
        if ($cachedStat.ContainsKey($lookup)) { $stat = $cachedStat[$lookup] }
        elseif ($workStat.ContainsKey($lookup)) { $stat = $workStat[$lookup] }
        $formatted = $xy + ' ' + $path + (Format-Stat $stat)
        if ($xy -eq '??') { $untracked.Add($formatted) }
        else {
            if ($xy[0] -ne ' ') { $staged.Add($formatted) }
            if ($xy[1] -ne ' ') { $unstaged.Add($formatted) }
        }
    }

    [Console]::Out.WriteLine('[git-commit-helper] branch: ' + $branch)
    [Console]::Out.WriteLine('[git-commit-helper] initial-commit: ' + $initialCommit)
    [Console]::Out.WriteLine('[git-commit-helper] merge-in-progress: ' + $mergeInProgress)
    [Console]::Out.WriteLine('[git-commit-helper] staged:')
    foreach ($line in $staged) { [Console]::Out.WriteLine('[git-commit-helper]   ' + $line) }
    [Console]::Out.WriteLine('[git-commit-helper] unstaged:')
    foreach ($line in $unstaged) { [Console]::Out.WriteLine('[git-commit-helper]   ' + $line) }
    [Console]::Out.WriteLine('[git-commit-helper] untracked:')
    foreach ($line in $untracked) { [Console]::Out.WriteLine('[git-commit-helper]   ' + $line) }
    [Console]::Out.WriteLine('[git-commit-helper] total: ' + $totalFiles + ' files, +' + $totalAdd + '/-' + $totalDel)
    exit 0
} catch {
    Write-Err $_.Exception.Message
    exit 1
}
```

- [ ] **Step 2: Run tests and verify they PASS**

Run: `powershell -NoProfile -ExecutionPolicy Bypass -File git-commit-helper\tests\run-tests.ps1`

Expected: `RESULT: 12 passed, 0 failed`, exit code 0.

- [ ] **Step 3: Commit**

```powershell
git add git-commit-helper/scripts
git commit -m "feat: add git-commit-helper analyze mode"
```

Expected: commit succeeds.

---

## Task 3: Failing commit-mode tests

**Files:**
- Modify: `git-commit-helper/tests/run-tests.ps1`

- [ ] **Step 1: Add commit-mode tests**

Append these functions and calls to `git-commit-helper/tests/run-tests.ps1` (before the final `Write-Host 'RESULT...'` line add the function calls; functions go before them):

```powershell
function Test-CommitQuotedMessage {
    $dir = New-TestRepo
    try {
        Write-FileUtf8 (Join-Path $dir 'f.txt') 'x'
        & git add f.txt
        $expected = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures\expected-msg.txt'), [System.Text.Encoding]::UTF8).Trim()
        $msgFile = Join-Path $dir 'msg.txt'
        Write-FileUtf8 $msgFile $expected
        & $script:helper commit -MessageFile $msgFile 2>&1 | Out-Null
        $code = $LASTEXITCODE
        Assert-ExitCode $code 0 'quoted message: exit 0'
        $log = ((git log -1 --format=%B) -join "`n").Trim()
        Assert-Equal $log $expected 'quoted message: message preserved exactly'
        Assert-Contains $log 'feat: add "quoted" feature' 'quoted message: subject preserved'
    } finally { Close-TestRepo $dir }
}

function Test-CommitPaths {
    $dir = New-TestRepo
    try {
        Write-FileUtf8 (Join-Path $dir 'one.txt') '1'
        Write-FileUtf8 (Join-Path $dir 'two.txt') '2'
        & git add one.txt two.txt
        $msgFile = Join-Path $dir 'msg.txt'
        Write-FileUtf8 $msgFile 'chore: add one'
        & $script:helper commit -MessageFile $msgFile -Paths 'one.txt' 2>&1 | Out-Null
        $code = $LASTEXITCODE
        Assert-ExitCode $code 0 'paths subset: exit 0'
        $files = ((git diff-tree --root --no-commit-id --name-only -r HEAD) -join "`n")
        Assert-Contains $files 'one.txt' 'paths subset: only one.txt committed'
        $status = ((git status --porcelain=v1) -join "`n")
        Assert-Contains $status 'A  two.txt' 'paths subset: two.txt remains staged'
    } finally { Close-TestRepo $dir }
}

function Test-EmptyMessage {
    $dir = New-TestRepo
    try {
        Write-FileUtf8 (Join-Path $dir 'f.txt') 'x'
        & git add f.txt
        $emptyFile = Join-Path $dir 'empty.txt'
        Write-FileUtf8 $emptyFile "   "
        & $script:helper commit -MessageFile $emptyFile 2>&1 | Out-Null
        $code = $LASTEXITCODE
        Assert-ExitCode $code 2 'empty message: exit 2'
        & git rev-parse -q --verify HEAD > $null 2>&1
        Assert-ExitCode $LASTEXITCODE 1 'empty message: no commit created'
    } finally { Close-TestRepo $dir }
}

function Test-HookFailure {
    $dir = New-TestRepo
    try {
        Write-FileUtf8 (Join-Path $dir 'f.txt') 'x'
        & git add f.txt
        Write-FileUtf8 (Join-Path $dir '.git\hooks\pre-commit') 'exit 1'
        $msgFile = Join-Path $dir 'msg.txt'
        Write-FileUtf8 $msgFile 'chore: should fail'
        & $script:helper commit -MessageFile $msgFile 2>&1 | Out-Null
        $code = $LASTEXITCODE
        Assert-ExitCode $code 1 'hook failure: exit non-zero'
        & git rev-parse -q --verify HEAD > $null 2>&1
        Assert-ExitCode $LASTEXITCODE 1 'hook failure: no commit created'
    } finally { Close-TestRepo $dir }
}

Test-CommitQuotedMessage
Test-CommitPaths
Test-EmptyMessage
Test-HookFailure
```

- [ ] **Step 2: Run tests and verify the new tests FAIL**

Run: `powershell -NoProfile -ExecutionPolicy Bypass -File git-commit-helper\tests\run-tests.ps1`

Expected: analyze tests PASS; the 4 commit tests FAIL (script errors because `commit` is not a valid mode in `ValidateSet`, exit code differs, or no commit created).

- [ ] **Step 3: Commit**

```powershell
git add git-commit-helper/tests/run-tests.ps1
git commit -m "test: add failing commit-mode tests"
```

Expected: commit succeeds.

---

## Task 4: Implement commit mode

**Files:**
- Modify: `git-commit-helper/scripts/git-commit-helper.ps1`

- [ ] **Step 1: Replace the script with the full two-mode version**

Replace the entire file with:

```powershell
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('analyze', 'commit')]
    [string]$Mode,

    [Parameter(Mandatory = $false)]
[string]$MessageFile,

    [Parameter(Mandatory = $false)]
    [string[]]$Paths
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Continue'

function Write-Err {
    param([string]$Text)
    [Console]::Error.WriteLine($Text)
}

function Get-NumStatMap {
    param([string[]]$DiffArgs)
    $map = @{}
    $lines = & git diff --numstat @DiffArgs 2>$null
    if ($LASTEXITCODE -ne 0) { return $map }
    foreach ($line in $lines) {
        $parts = $line -split "`t"
        if ($parts.Count -ge 3) {
            $map[$parts[2]] = @{ Add = $parts[0]; Del = $parts[1] }
        }
    }
    return $map
}

function Format-Stat {
    param($Stat)
    if ($null -eq $Stat -or $Stat.Add -eq '-') { return '' }
    return (' (+' + $Stat.Add + '/-' + $Stat.Del + ')')
}

if ($Mode -eq 'commit') {
    try {
        if ([string]::IsNullOrWhiteSpace($MessageFile)) {
            Write-Err '[git-commit-helper] error: -MessageFile is required'
            exit 2
        }
        if (-not (Test-Path -LiteralPath $MessageFile)) {
            Write-Err '[git-commit-helper] error: message file not found: ' + $MessageFile
            exit 2
        }
        $msg = [IO.File]::ReadAllText($MessageFile)
        if ([string]::IsNullOrWhiteSpace($msg)) {
            Write-Err '[git-commit-helper] error: message file is empty'
            exit 2
        }

        if ($PSBoundParameters.ContainsKey('Paths') -and $Paths.Count -gt 0) {
            & git add -- @Paths
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            & git commit -F $MessageFile -- @Paths
            exit $LASTEXITCODE
        } else {
            & git add -A
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            & git commit -F $MessageFile
            exit $LASTEXITCODE
        }
    } catch {
        Write-Err $_.Exception.Message
        exit 1
    }
}

try {
    $gitDir = (& git rev-parse --git-dir 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { Write-Err $gitDir; exit 1 }
    $branch = (& git branch --show-current).Trim()
    if ([string]::IsNullOrWhiteSpace($branch)) { $branch = '(detached)' }
    & git rev-parse -q --verify HEAD > $null 2>&1
    $initialCommit = if ($LASTEXITCODE -ne 0) { 'yes' } else { 'no' }
    $mergeInProgress = if (Test-Path -LiteralPath (Join-Path $gitDir 'MERGE_HEAD')) { 'yes' } else { 'no' }

    $cachedStat = Get-NumStatMap @('--cached')
    $workStat = Get-NumStatMap @()

    $staged = New-Object System.Collections.Generic.List[string]
    $unstaged = New-Object System.Collections.Generic.List[string]
    $untracked = New-Object System.Collections.Generic.List[string]

    $totalAdd = 0
    $totalDel = 0
    foreach ($s in @($cachedStat.Values) + @($workStat.Values)) {
        if ($s.Add -ne '-') {
            $totalAdd += [int]$s.Add
            $totalDel += [int]$s.Del
        }
    }

    $lines = & git status --porcelain=v1
    $totalFiles = 0
    foreach ($raw in $lines) {
        if ($raw.Length -lt 3) { continue }
        $xy = $raw.Substring(0, 2)
        $path = $raw.Substring(3)
        $totalFiles++
        $lookup = $path
        if ($path -match ' -> ') { $lookup = ($path -split ' -> ')[-1] }
        $stat = $null
        if ($cachedStat.ContainsKey($lookup)) { $stat = $cachedStat[$lookup] }
        elseif ($workStat.ContainsKey($lookup)) { $stat = $workStat[$lookup] }
        $formatted = $xy + ' ' + $path + (Format-Stat $stat)
        if ($xy -eq '??') { $untracked.Add($formatted) }
        else {
            if ($xy[0] -ne ' ') { $staged.Add($formatted) }
            if ($xy[1] -ne ' ') { $unstaged.Add($formatted) }
        }
    }

    [Console]::Out.WriteLine('[git-commit-helper] branch: ' + $branch)
    [Console]::Out.WriteLine('[git-commit-helper] initial-commit: ' + $initialCommit)
    [Console]::Out.WriteLine('[git-commit-helper] merge-in-progress: ' + $mergeInProgress)
    [Console]::Out.WriteLine('[git-commit-helper] staged:')
    foreach ($line in $staged) { [Console]::Out.WriteLine('[git-commit-helper]   ' + $line) }
    [Console]::Out.WriteLine('[git-commit-helper] unstaged:')
    foreach ($line in $unstaged) { [Console]::Out.WriteLine('[git-commit-helper]   ' + $line) }
    [Console]::Out.WriteLine('[git-commit-helper] untracked:')
    foreach ($line in $untracked) { [Console]::Out.WriteLine('[git-commit-helper]   ' + $line) }
    [Console]::Out.WriteLine('[git-commit-helper] total: ' + $totalFiles + ' files, +' + $totalAdd + '/-' + $totalDel)
    exit 0
} catch {
    Write-Err $_.Exception.Message
    exit 1
}
```

- [ ] **Step 2: Run the full test suite and verify all PASS**

Run: `powershell -NoProfile -ExecutionPolicy Bypass -File git-commit-helper\tests\run-tests.ps1`

Expected: `RESULT: 22 passed, 0 failed`, exit code 0.

- [ ] **Step 3: Commit**

```powershell
git add git-commit-helper/scripts/git-commit-helper.ps1
git commit -m "feat: add git-commit-helper commit mode"
```

Expected: commit succeeds.

---

## Task 5: Write SKILL.md

**Files:**
- Create: `git-commit-helper/SKILL.md`

- [ ] **Step 1: Write the skill instructions**

Create `git-commit-helper/SKILL.md` (English body for cross-agent portability; Chinese triggers in frontmatter):

```markdown
---
name: git-commit-helper
description: Analyze the current git changes, generate a Conventional Commits message, confirm with the user, then commit. 当用户说「帮我提交代码」「提交一下」「commit this」「commit my changes」时使用。Use when asked to commit code after changes are made.
---

# git-commit-helper

## When to use

Use when the user asks to commit code: "帮我提交代码", "提交一下", "commit this", "commit my changes", "commit".

## Prerequisites

- `git` and `powershell` available on PATH.
- The helper script `scripts/git-commit-helper.ps1` lives in this skill directory. Resolve paths relative to this directory.

## Hard rules

1. NEVER run `git commit` before the user explicitly confirms BOTH the scope and the message.
2. NEVER commit files outside the scope the user confirmed.
3. If the helper script reports an error, show the raw error to the user. Do not guess, retry, or work around it.
4. If the repository documents its own commit conventions (CONTRIBUTING.md, commitlint config, etc.), follow those over the defaults below.

## Workflow

### Step 1: Analyze

Run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts/git-commit-helper.ps1" analyze
```

The output is a fixed-format block, for example:

```text
[git-commit-helper] branch: main
[git-commit-helper] initial-commit: no
[git-commit-helper] merge-in-progress: no
[git-commit-helper] staged:
[git-commit-helper]   A  src/new.py  (+12/-0)
[git-commit-helper] unstaged:
[git-commit-helper]   M  src/foo.py  (+5/-2)
[git-commit-helper] untracked:
[git-commit-helper]   ?? docs/note.md
[git-commit-helper] total: 3 files, +17/-2
```

- If `total: 0 files` appears: tell the user there is nothing to commit and STOP.
- If `merge-in-progress: yes` appears: ask the user how to proceed before continuing.

### Step 2: Show scope

Show the user the full output block verbatim. Do not summarize.

Ask: commit everything, exclude files, or cancel.

- Everything: continue with all files.
- Exclude: note the exact paths the user wants excluded, continue with the remaining files only.
- Cancel: stop.

### Step 3: Generate the message

Follow this decision tree.

#### Type (pick exactly one)

| Type | Use when |
| --- | --- |
| feat | New user-facing feature |
| fix | Bug fix |
| refactor | Behavior-preserving code change |
| docs | Documentation only |
| style | Formatting/whitespace, no behavior change |
| test | Adding or fixing tests |
| perf | Performance improvement |
| build | Build system or dependency changes |
| ci | CI configuration changes |
| chore | Maintenance, tooling, or misc |

If changes span multiple types, pick the dominant one. If still tied, prefer in this order: feat, fix, refactor, docs, chore.

#### Scope

- If the repository documents a scope convention, follow it.
- Otherwise use the top-level directory of the main changed files, e.g. `feat(api): ...`.
- If no single directory dominates, omit the scope.

#### Subject

- Imperative mood, e.g. "add login", not "added login".
- 50 characters or fewer.
- Lowercase first letter, no trailing period.

#### Body

- Write a body ONLY when there is a "why": motivation, trade-offs, impact.
- Never list changed files one by one.
- Use blank line between subject and body.

#### Breaking change

If the change is breaking, add `!` after the type/scope in the subject (e.g. `feat(api)!: ...`) and include a `BREAKING CHANGE: <description>` line in the body footer.

### Step 4: Write the message to a file

Compose the full message in a variable, normalize line endings to LF, then write UTF-8 WITHOUT BOM:

```powershell
$msg = $msg -replace "`r`n", "`n"
[IO.File]::WriteAllText("$env:TEMP\gch-msg.txt", $msg, (New-Object System.Text.UTF8Encoding($false)))
```

### Step 5: Confirm with the user

Show the user the confirmed scope summary AND the full message. Wait for explicit approval. If the user edits the message, update the file and show it again.

### Step 6: Commit

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts/git-commit-helper.ps1" commit -MessageFile "$env:TEMP\gch-msg.txt"
```

If the user excluded files, pass them explicitly:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts/git-commit-helper.ps1" commit -MessageFile "$env:TEMP\gch-msg.txt" -Paths "path/to/a.txt" "path/to/b.txt"
```

Omit `-Paths` when committing everything.

### Step 7: Verify

Run `git log -1 --stat` and report the result to the user.
```

- [ ] **Step 2: Commit**

```powershell
git add git-commit-helper/SKILL.md
git commit -m "docs: add git-commit-helper skill instructions"
```

Expected: commit succeeds.

---

## Task 6: Install to Codex skills directory

**Files:**
- Copy: `git-commit-helper/SKILL.md` and `git-commit-helper/scripts/` to `C:\Users\Sunny\.codex\skills\git-commit-helper\`

This task writes outside the workspace (`C:\Users\Sunny\.codex\skills`) and REQUIRES escalation approval at execution time.

- [ ] **Step 1: Create install directory and copy files**

```powershell
New-Item -ItemType Directory -Force -Path "C:\Users\Sunny\.codex\skills\git-commit-helper\scripts" | Out-Null
Copy-Item -LiteralPath "git-commit-helper\SKILL.md" -Destination "C:\Users\Sunny\.codex\skills\git-commit-helper\SKILL.md" -Force
Copy-Item -LiteralPath "git-commit-helper\scripts\git-commit-helper.ps1" -Destination "C:\Users\Sunny\.codex\skills\git-commit-helper\scripts\git-commit-helper.ps1" -Force
```

- [ ] **Step 2: Smoke-test the installed script**

Run in a throwaway repo:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\Sunny\.codex\skills\git-commit-helper\scripts\git-commit-helper.ps1" analyze
```

Expected: output starts with `[git-commit-helper] branch:` and exits 0.

- [ ] **Step 3: Commit**

```powershell
git add -A
git commit -m "chore: finalize git-commit-helper skill"
```

Expected: commit succeeds (no source changes; commit only if files changed, otherwise skip).

---

## Task 7: Final verification

**Files:** none (verification only)

- [ ] **Step 1: Run full test suite from a clean state**

```powershell
git status --short
powershell -NoProfile -ExecutionPolicy Bypass -File git-commit-helper\tests\run-tests.ps1
```

Expected: clean working tree (or only expected files), `RESULT: 22 passed, 0 failed`, exit 0.

- [ ] **Step 2: Confirm installed layout**

```powershell
Get-ChildItem -Recurse "C:\Users\Sunny\.codex\skills\git-commit-helper"
```

Expected: `SKILL.md` and `scripts/git-commit-helper.ps1` present.

- [ ] **Step 3: Report completion**

Report: tests pass, skill installed, and Codex will auto-discover `git-commit-helper` in the next session. The user can then say "帮我提交代码" to trigger it.

---

## Plan Corrections (applied during Task 3-4 execution)

1. **`git diff-tree --root`**: Test-CommitPaths runs in a fresh repo, so the commit under test is a ROOT commit. `git diff-tree` omits root-commit diffs unless `--root` is passed. Test updated accordingly.
2. **`$ErrorActionPreference = 'Continue'` instead of `'Stop'`**: In PowerShell 5.1, `Stop` combined with a caller-side `2>&1` redirection converts native git stderr into an ErrorRecord and throws (observed: `git add -A` throwing on the CRLF autocrlf warning, aborting the commit with exit 1). The script already handles git failures via explicit `$LASTEXITCODE` checks and uses try/catch for terminating errors (missing git, .NET exceptions), so `Continue` is correct and robust.
3. **`git commit -F $MessageFile -- @Paths`**: The original plan code staged the confirmed paths but committed ALL staged files, which would commit files outside the user-confirmed scope (Test-CommitPaths would fail). Passing the pathspec to `git commit` restricts the commit to exactly the confirmed paths.
4. **SKILL.md example output**: The unstaged example line was written as `M  src/foo.py` in the plan, but the actual fixed format prefixes unstaged lines with ` M` (porcelain convention). SKILL.md uses the actual format.
