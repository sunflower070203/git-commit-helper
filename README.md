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

## 分发渠道

当前以 GitHub 仓库为主渠道；以下渠道均已调研，状态与门槛各不相同，发布前需确认选择哪些（可并行）。

| 渠道 | 状态 | 门槛 / 说明 |
| --- | --- | --- |
| GitHub 仓库 | 已上线 | 零门槛，当前主渠道 |
| ClawHub | 已发布 | 免费发布、无上架费；需注册免费账号 |
| npx / npm | 已发布 | 需 npm 账号；包名 `git-commit-helper-skill` |
| OpenAI 官方市场 | 待提交 | 需插件提交门户审核，ChatGPT / Codex 共用目录 |
| agentskills.io 规范 | 已兼容 | 目录结构与 frontmatter 符合开放标准 |

### ClawHub

ClawHub 是 OpenClaw 官方的技能/插件注册中心。发布免费，但官方明确不支持付费技能或按次定价——如果想靠技能直接变现，ClawHub 不是合适渠道；适合公开分发与曝光。发布命令：

```powershell
npm i -g clawhub
clawhub login          # GitHub 账号登录；无头环境用 clawhub login --token clh_...
clawhub whoami
clawhub skill publish ./git-commit-helper --slug git-commit-helper --name "Git Commit Helper" --changelog "Initial release"
```

首次发布版本为 1.0.0，后续重复发布自动递增 patch 版本；`--dry-run` 可先预览。发布前建议在 SKILL.md 元数据中声明依赖（git、powershell）与环境要求。第三方报道称 ClawHub 生态可一键导入 Claude、Codex、Cursor，正式发布前建议在官网确认导入范围。

已发布（2026-08-20）：[@sunflower070203/git-commit-helper](https://clawhub.ai/sunflower070203/skills/git-commit-helper) v1.0.0。OpenClaw 用户安装：

```powershell
clawhub install @sunflower070203/git-commit-helper
```

注意：SKILL.md 未声明 license 时，ClawHub 默认标为 MIT-0。

### npx / npm

把 skill 打包成 npm 包，用户执行 `npx <包名>` 即可安装到 `~/.claude/skills/` 或 `.codex/skills/`。生态已有现成脚手架（如 `@ubuligan/npm-skill-publisher`、`pm-claude-skills`、`skillhu`），也可手写一个安装脚本。

包名可用性（2026-08-20 查询 npm registry）：

- `git-commit-helper`：已被占用（v0.0.1）
- `@sunflower070203/git-commit-helper`：可用
- `git-commit-helper-skill`：已锁定（本仓库 `package.json`）
- `git-commit-helper-cli`：可用

本仓库根目录即 npm 包（`package.json` + `bin/install.js`），`files` 只打包 `git-commit-helper/` 与 `bin/`，不复制第二份 skill。发布后用户可执行：

```powershell
npx git-commit-helper-skill --codex    # 或 --claude；不传参数默认 codex
```

已发布（2026-08-20）：[git-commit-helper-skill@1.0.0](https://www.npmjs.com/package/git-commit-helper-skill)（MIT），`npm pack` 与临时目录端到端安装均已验证。

风险：npm 包名一旦发布很难回收；需要维护版本号与更新流程。

### OpenAI 官方市场

ChatGPT 与 Codex 共用「通用插件目录」，公开插件需在[插件提交门户](https://developers.openai.com/plugins/deploy/submission)提交，审核通过后由作者手动发布。开发阶段可用本地 marketplace 先行测试。说明：该页面当前直连返回 403，此处为搜索结果摘要，正式提交前需再次核实流程细节。

### agentskills.io 规范兼容

本 skill 的目录结构（`SKILL.md` + `scripts/` + `tests/`）与 frontmatter（`name`、`description`）符合 [Agent Skills 开放规范](https://agentskills.io/specification)，可用官方校验工具验证：

```powershell
npx skills-ref validate ./git-commit-helper
```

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

npm 包（git-commit-helper-skill）
├── package.json
├── bin/
│   └── install.js              # npx 安装器：复制 skill 到 codex/claude 技能目录
└── git-commit-helper/          # 与上方同一份目录，不重复维护
```

## 测试

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File git-commit-helper\tests\run-tests.ps1
```

预期输出：`RESULT: 22 passed, 0 failed`，退出码 0。

覆盖场景：空改动、混合改动 + 未跟踪文件、初始提交、merge 进行中、含引号/emoji/中文/多行的提交消息、排除路径提交、空消息拒绝、pre-commit hook 失败。

最近一次复核（2026-08-20）：`RESULT: 22 passed, 0 failed`，退出码 0。

## 环境要求

- Windows，PowerShell 5.1+，git CLI（2.22+，需要 `git branch --show-current`）
- 兼容 Codex、ChatGPT 及可读取 SKILL.md 的其他 LLM agent

## 设计文档

- 设计：[docs/superpowers/specs/2026-08-12-git-commit-helper-design.md](docs/superpowers/specs/2026-08-12-git-commit-helper-design.md)
- 实施计划：[docs/superpowers/plans/2026-08-12-git-commit-helper.md](docs/superpowers/plans/2026-08-12-git-commit-helper.md)
