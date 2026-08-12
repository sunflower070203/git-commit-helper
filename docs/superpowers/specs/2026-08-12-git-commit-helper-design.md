# git-commit-helper 设计文档

日期：2026-08-12
状态：已评审，待用户最终确认

## 1. 背景与目标

痛点：Codex 及推理能力较弱的其他 LLM agent 在执行 git 提交时，机械步骤（解析 `git status` 输出、统计 diff、拼接 `git commit` 命令）容易出错，消耗额外 token 和时间。

目标：把机械步骤代码化，模型只负责两件事——判断改动语义、生成符合 Conventional Commits 的提交信息。一套资产同时服务 Codex 和其他 LLM agent（Claude Code、Cursor、Aider 等），内容不依赖任何 Codex 专属工具。

## 2. 范围与边界

处理范围：全部改动（已暂存 + 未暂存 + 未跟踪），先展示完整范围清单，用户确认后才执行提交。

明确不做：
- 不 push、不建分支、不 amend
- 不修改文件内容
- 不处理多个仓库
- 不在用户确认前自动执行 `git add`

## 3. 架构

```
git-commit-helper/
├── SKILL.md                    # 低层逐步指令 + Conventional Commits 决策树
└── scripts/
    └── git-commit-helper.ps1   # 机械层：analyze / commit 两个模式
```

依赖：git、PowerShell 5.1+（Windows 自带）。选 PowerShell 而非 Python 的原因：本机 Python PATH 混乱，而 PowerShell 是 Codex shell 与 Windows 原生保证存在的运行时。

## 4. 脚本规格

### 4.1 analyze 模式

输出固定格式文本块，agent 逐字读取，不得自行解释：

```
[git-commit-helper] branch: main
[git-commit-helper] initial-commit: no
[git-commit-helper] merge-in-progress: no
[git-commit-helper] staged:
  M  src/foo.py  (+5/-2)
[git-commit-helper] unstaged:
  M  src/bar.py  (+3/-1)
[git-commit-helper] untracked:
  ?? docs/note.md
[git-commit-helper] total: 3 files, +8/-3
```

实现要点：
- 用 `git status --porcelain=v1` 解析，按 staged / unstaged / untracked 分组展示
- 统计用 `git diff --stat` 与 `git diff --cached --stat` 合并计算
- 不 dump diff 全文，避免无谓消耗 token
- 输出 merge-in-progress 与 initial-commit 标志，供流程分支判断

### 4.2 commit 模式

参数：
- `-MessageFile <path>`（必填，非空校验，空则拒绝提交）
- `-Paths <string[]>`（可选，默认全部改动）

流程：按指定路径执行 `git add -- <paths>`，随后 `git commit -F <messageFile>`。

安全规则：
- 用 `-F` 读消息文件，天然规避引号/换行转义问题
- 路径用参数数组传递，规避空格问题
- 任何 git 错误：原样透传 stderr，返回非零退出码；不删除消息文件；不自动重试
- 成功返回 0

## 5. SKILL.md 流程（低层、逐步）

1. 运行 `analyze`；无改动则直接告知用户并结束。
2. 逐字展示范围摘要给用户。
3. 用户确认：全部提交 / 排除某些文件 / 取消。
4. 按第 6 节决策树生成提交信息。
5. 消息写入临时文件，向用户展示「范围 + 完整消息」二次确认。
6. 用户明确确认后，调用 `commit` 模式。
7. 提交后运行 `git log -1 --stat` 验证，向用户报告结果。

## 6. Conventional Commits 决策树

- type 表：feat / fix / refactor / docs / chore / style / test / perf / build / ci；一次提交只选一个，混合改动按主导类型
- scope：优先项目已文档化的约定（CONTRIBUTING.md、README 等）；否则取主要改动文件所在目录
- 标题：祈使句、≤50 字符、小写开头
- body：仅在存在「为什么」时书写，说明动机与影响；禁止逐文件罗列改动
- breaking change：使用 `BREAKING CHANGE:` 标注

## 7. 硬性规则

- 未获用户明确确认，禁止执行 commit
- 禁止提交用户确认范围之外的文件
- git 报错必须原样呈现，不得猜测、不得自动修复
- 仓库已有文档化提交规范时，优先于本 skill 默认规则

## 8. 错误处理

| 场景 | 处理 |
| --- | --- |
| 无改动 | analyze 输出空清单，流程直接结束 |
| merge 进行中 | analyze 输出标志，agent 询问用户如何处理 |
| 消息文件为空 | commit 模式拒绝执行，返回错误 |
| pre-commit hook 失败 | 原样报告 stderr，不重试 |
| git 不在 PATH | 原样报错 |

## 9. 可移植性

- SKILL.md 正文用英文撰写，只依赖 git + PowerShell 命令，不含 Codex 专属工具调用
- frontmatter description 含中英触发词（「帮我提交代码」「commit」等）
- 其他 agent 移植时仅需更换挂载/触发方式（如 Claude Code 的 slash command），脚本零改动

## 10. 测试计划

在临时测试仓库中覆盖：
1. 空改动
2. 混合改动 + untracked 文件
3. 含引号、emoji、多行的提交消息
4. 排除路径提交
5. pre-commit hook 失败
6. merge 进行中
7. 初始提交（仓库尚无 commit）

## 11. 交付物与安装

- 本设计文档（`docs/superpowers/specs/`）
- skill 安装至 `C:\Users\Sunny\.codex\skills\git-commit-helper\`（工作区外目录，实施阶段需用户授权）
- 安装结构：`SKILL.md`、`scripts/git-commit-helper.ps1`

## 12. 后续步骤

1. 用户评审本设计文档
2. 通过后调用 writing-plans 生成实施计划
3. 实施阶段按标准 skill 流程（skill-creator）创建并验证 skill
