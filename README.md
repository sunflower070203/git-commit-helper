# git-commit-helper

一个 Codex skill：分析当前 git 改动，按 [Conventional Commits](https://www.conventionalcommits.org/) 规范生成提交信息，用户确认后自动提交。

核心设计：机械步骤（解析 `git status`、统计 diff、执行提交）全部由 PowerShell 脚本确定性完成，模型只负责判断改动语义和生成提交信息。因此它既适合 Codex，也适合推理能力较弱的其他 LLM agent（Claude Code、Cursor、Aider 等）——移植时只需更换触发方式，脚本零改动。

## 功能

- `analyze`：输出固定格式的改动范围摘要（分支、是否初始提交、是否 merge 进行中、暂存/未暂存/未跟踪文件清单、增删行统计）
- `commit`：按确认范围 `git add` 后执行 `git commit -F`，天然规避引号/换行转义问题
- 确认关卡：展示范围清单 + 完整提交信息，用户明确确认前绝不提交

## 安装

1. 将本仓库的 `git-commit-helper/` 目录复制到 Codex skills 目录：

   ```powershell
   Copy-Item -Recurse -Force git-commit-helper "C:\Users\Sunny\.codex\skills\"
   ```

2. 重启 Codex 会话（skill 在会话启动时自动发现）。

3. 说「帮我提交代码」即可触发。

## 使用流程

1. 模型运行 `analyze` 获取改动摘要，原样展示给你
2. 你确认：全部提交 / 排除某些文件 / 取消
3. 模型按决策树生成提交信息，展示给你二次确认
4. 确认后执行提交，`git log -1 --stat` 验证结果

## 项目结构

```
git-commit-helper/
├── SKILL.md                    # 模型指令 + Conventional Commits 决策树
├── scripts/
│   └── git-commit-helper.ps1   # analyze / commit 两个模式
└── tests/
    ├── fixtures/expected-msg.txt
    └── run-tests.ps1           # 依赖零、基于临时 git 仓库的测试框架
```

## 测试

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File git-commit-helper\tests\run-tests.ps1
```

预期输出：`RESULT: 22 passed, 0 failed`，退出码 0。

覆盖场景：空改动、混合改动 + 未跟踪文件、初始提交、merge 进行中、含引号/emoji/中文/多行的提交消息、排除路径提交、空消息拒绝、pre-commit hook 失败。

## 环境要求

- Windows，PowerShell 5.1+，git CLI（2.22+，需要 `git branch --show-current`）
- 兼容 Codex、ChatGPT 及可读取 SKILL.md 的其他 LLM agent

## 设计文档

- 设计：[docs/superpowers/specs/2026-08-12-git-commit-helper-design.md](docs/superpowers/specs/2026-08-12-git-commit-helper-design.md)
- 实施计划：[docs/superpowers/plans/2026-08-12-git-commit-helper.md](docs/superpowers/plans/2026-08-12-git-commit-helper.md)
