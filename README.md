# Knowledge Bridge

**A task-to-knowledge workflow for DeepSeek Harness, OpenViking, and Obsidian.**

Chief uses selected Obsidian knowledge to handle a task in DeepSeek Harness, then returns useful lessons to an Obsidian review inbox. The goal is to carry project decisions and working context across conversations without letting the agent rewrite the source of truth.

[Quickstart](#quickstart) · [How Chief uses the knowledge](#how-chief-uses-the-knowledge) · [Architecture](#architecture) · [OpenViking](#openviking-the-agent-context-layer) · [End-to-end flow](#how-the-three-layers-work-together) · [Live setup](#live-setup) · [Operational notes](#operational-notes) · [Project status](#project-status) · [中文简介](#中文简介)

> **Project status:** integration prototype. The offline demo is reproducible without an API key. Live setup requires the three upstream tools.

## Quickstart

Requires **Node.js 22+**. No dependencies to install, model requests to make, or existing notes to expose. Run from the repository root:

```sh
node --test
```

The integration test runs the same sync script used by the live setup against a local mock of the OpenViking API. It imports a synthetic reference, exports a synthetic Chief memory as a draft, then runs a second sync to verify that the same work is not repeated.

```text
Obsidian reference:  fictional-orchard.md
OpenViking result:   one resource indexed
Obsidian draft:      new Markdown file with status: draft
Second sync:         0 indexed, 0 new drafts
```

Open [the example vault](example-vault/) in Obsidian to see the folder layout, or inspect [the fictional reference](example-vault/inbox/references/fictional-orchard.md) directly. The test writes to a temporary directory, not the example vault.

## How Chief uses the knowledge

DeepSeek Harness is the **execution layer**. You give Chief the job in Harness, not in the sync script. The [upstream OpenViking integration](https://github.com/volcengine/OpenViking/blob/main/docs/en/agent-integrations/17-dsh.md) supplies recall and capture. Knowledge Bridge supplies the two Obsidian inboxes and the rules for what crosses their boundaries.

| Stage | What happens in DeepSeek Harness | What persists |
| --- | --- | --- |
| **1. Start a task** | You ask Chief to plan, compare options, or continue a project. | The canonical notes are unchanged. |
| **2. Load relevant context** | With recall enabled, the OpenViking plugin supplies relevant resources and memories. Chief can also query OpenViking through the plugin's tools when it needs more context. | Selected Obsidian references and earlier memories remain in their separate OpenViking collections. |
| **3. Do the work** | Chief uses the recalled constraints and prior decisions to reason about the current request. If the task calls for actions, the tools and permissions configured in Harness determine what it can actually do. | A retrieved note gives context; it does not grant permission or guarantee that the answer is correct. |
| **4. Capture and review** | With capture enabled, task turns enter OpenViking's memory workflow. The bridge exports eligible Chief memories as **drafts**, not as edits to canonical notes. | You decide what to promote in Obsidian and what belongs in the reference inbox for a future task. |

### Walkthrough: continue a project in a fresh conversation

This is a manual illustration of the **live** workflow, using fictional data. The offline test above checks the bridge, not Chief's model behavior.

1. Put [the orchard note](example-vault/inbox/references/fictional-orchard.md) into the reference inbox and run the bridge. The note says the fictional team chose pears for the north plot and wants two weeks of shade observations before reconsidering.
2. In a new Chief conversation, ask: *“Use the orchard project notes to propose the next action. Tell me which decision is already made and what still needs evidence.”* A grounded answer should retain the pear-tree decision and suggest collecting shade observations. It should not invent findings or reopen the decision as if none had been made.
3. After the task, run the bridge again. If OpenViking produced an eligible Chief memory, inspect the new draft and its source URI. If no draft appears, check upstream capture and memory extraction first; a completed conversation does not guarantee a new draft.
4. If a lesson is worth keeping, edit or promote it in Obsidian and explicitly select it for sharing. In a later Harness conversation, ask Chief to continue the work without re-pasting the note. Check what it actually recalls instead of assuming the memory was used.

The distinction matters: **recall provides context, Harness performs the task, and a person decides what becomes knowledge.**

## Architecture

```mermaid
flowchart LR
    U["Human editor"]
    subgraph O["Obsidian"]
        R["Reference inbox"]
        D["Draft inbox"]
        K["Canonical notes"]
    end
    B["Knowledge Bridge"]
    V[("OpenViking")]
    C["Chief · DeepSeek Harness"]
    T["Task result"]

    U -->|"Choose what to share"| R
    R -->|"Read selected Markdown"| B
    B -->|"Index in a scoped collection"| V
    U -->|"Assign a task"| C
    C <-->|"Recall references / capture memories"| V
    C -->|"Plan, answer or act within permissions"| T
    V -->|"Read selected Chief memories"| B
    B -->|"Create reviewable notes"| D
    D -->|"Review and promote manually"| U
    U -->|"Write approved notes"| K
```

| Component | Responsibility |
| --- | --- |
| **Knowledge Bridge** | Imports the selected reference files, exports Chief drafts, and tracks revisions across syncs. |
| **DeepSeek Harness** | Runs the Chief agent. The bridge does not run a model or start the agent. |
| **OpenViking** | Organizes and retrieves the agent’s available context: reference resources, memories, and registered skills. |
| **Obsidian** | Holds both inboxes and the separate, human-maintained knowledge base. |

## OpenViking: the agent context layer

OpenViking is the **context layer**, not just a conversation-memory store. It organizes the material an agent can draw on to do work. In this system, Obsidian is authoritative for approved notes, OpenViking provides working context, and Harness decides what the agent can execute.

| Context type | What it answers | How it fits here |
| --- | --- | --- |
| **Resources** | What facts, source documents, or project constraints should inform this task? | The bridge indexes Markdown explicitly selected in Obsidian. OpenViking also supports other resources upstream, such as repositories and web pages; those import paths are outside this bridge. |
| **Memories** | What did we decide previously, and what did we learn? | The Harness plugin captures turns into OpenViking sessions when enabled. OpenViking can extract reusable memories. The bridge exports selected Chief event, case, and experience memories as drafts, not full transcripts. |
| **Skills** | Is there an established procedure for doing this kind of work? | The upstream integration can retrieve registered skills as context. This demo does not sync skill files from Obsidian. A retrieved skill can guide Chief, but available tools and permissions still come from Harness. |

[OpenViking's upstream design](https://github.com/volcengine/OpenViking) organizes context under `viking://` URIs in a browsable hierarchy. For semantically processed content it supports progressive loading: **L0** to decide whether something is relevant, **L1** to understand the key points, and **L2** to read the full source when necessary. That gives the agent a way to narrow its search before reading details. The public bridge imports its selected references with `vectors_only`; it does **not** guarantee L0/L1 summaries for those imports or implement its own retrieval engine. The [DeepSeek Harness integration](https://github.com/volcengine/OpenViking/blob/main/docs/en/agent-integrations/17-dsh.md) supplies prompt-time recall and explicit OpenViking tools.

## How the three layers work together

| Boundary | What crosses it | What stays behind |
| --- | --- | --- |
| **Obsidian → OpenViking** | The bridge reads intentionally selected reference files and updates their entries in a scoped OpenViking resource collection. | Canonical notes outside the inbox, attachments, and the rest of the vault. |
| **OpenViking → DeepSeek Harness** | With recall configured, the plugin provides relevant context when Chief receives a prompt. Chief can request more detail if needed. | OpenViking does not gain the authority to launch tools or decide what is approved. |
| **DeepSeek Harness → OpenViking** | With capture enabled, selected session context can become reusable memory through OpenViking’s memory pipeline. | Plans or suggested actions are not evidence of execution; tool results and approvals still belong to the Harness task. |
| **OpenViking → Obsidian** | The bridge reads eligible Chief-peer memory Markdown and creates a draft with a source URI, without overwriting existing notes. | The rest of OpenViking’s resources, skills, and session data are not mirrored to the vault. |
| **Obsidian → the next task** | You verify the draft, incorporate useful parts into canonical notes, then explicitly select the approved material for future recall. | A generated draft does not automatically become canonical or enter the reference inbox. Chief may still recall agent memory directly, so a recalled memory is not proof of human approval. |

```mermaid
sequenceDiagram
    actor U as User
    participant O as Obsidian
    participant B as Knowledge Bridge
    participant V as OpenViking
    participant H as Chief in DeepSeek Harness
    U->>O: Select reference Markdown
    B->>O: Read reference inbox
    B->>V: Index scoped resources
    U->>H: Start or continue a task
    H->>V: Recall relevant context
    V-->>H: Resources, memories, or skills
    H-->>U: Work within configured tool permissions
    H->>V: Capture task turns, when enabled
    B->>V: Read eligible Chief memories
    B->>O: Create Markdown drafts
    U->>O: Review, edit, and selectively re-share
```

**When context disagrees:** ask Chief to identify the sources and separate a documented decision from an agent memory. If a current Obsidian reference and an earlier memory conflict, review and refresh the reference. The bridge does not adjudicate conflicts or automatically delete older memories.

### Sync behavior

- **References in:** The bridge reads top-level, non-hidden Markdown files up to 256 KiB. Each selected file maps to a stable resource ID derived from its filename; a content digest prevents redundant writes. Removing a previously indexed file removes its corresponding resource from the bridge’s collection on a later sync.
- **Drafts out:** The bridge reads Markdown from the Chief peer’s event, case, and experience memories. Drafts carry a source URI and review status. They are created as new files; an existing file with the same name is never replaced. A changed memory can produce a new draft.
- **State stays local:** The state file records which references and memory versions the bridge has seen. Use one state file per inbox and OpenViking workspace. The public repository does not include a live state file.

## Live setup

1. Install [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), [OpenViking](https://github.com/volcengine/OpenViking), and [Obsidian](https://obsidian.md/). The original integration used **OpenViking 0.5.6**; other versions are not verified. Start with an isolated workspace and configure the Harness agent to use the `chief-obsidian` peer.
2. Create a dedicated inbox with real `references/` and `drafts/` directories. Keep it separate from your canonical notes. Add one harmless Markdown file to `references/`.
3. Copy [the config template](config/ovcli.example.json) to a private location outside the repository. Set your OpenViking loopback address and API key there. Keep the key out of your vault and Git.
4. Run a single sync and inspect the draft inbox before scheduling anything:

```sh
OPENVIKING_CONFIG=/absolute/path/to/private/ovcli.conf \
KNOWLEDGE_INBOX=/absolute/path/to/demo/inbox \
KNOWLEDGE_SYNC_STATE=/absolute/path/to/private/demo-state.json \
node scripts/vault-sync.mjs
```

| Environment variable | Purpose | Default |
| --- | --- | --- |
| `OPENVIKING_CONFIG` | JSON file with `url` and `api_key`. | `~/.openviking/ovcli.conf` |
| `KNOWLEDGE_INBOX` | Folder containing `references/` and `drafts/`. | `example-vault/inbox/` |
| `KNOWLEDGE_SYNC_STATE` | Sync state file. Its parent directory must already exist. | `scripts/vault-sync-state.json` |

## Operational notes

- **Separate trust zones.** Canonical notes are outside both inboxes. Copy only what you intend the agent to see into `references/`. Review drafts before promoting them.
- **Local service, not necessarily offline models.** The bridge accepts only `http://127.0.0.1:<port>` for OpenViking and rejects HTTP redirects. Hosted generation or embedding services may still receive selected text, depending on your upstream configuration.
- **Keep your first run small.** Use a dedicated workspace and synthetic notes. If nothing appears in `drafts/`, check whether Chief has actually written an eligible memory to the configured peer. Importing a reference does not generate a draft on its own.
- **Do not share the live workspace.** This repository ships a sanitized script, a config template, and fictional examples. No real notes, conversation histories, credentials, or model state are included.

## Repository map

| Path | What to look at |
| --- | --- |
| [`scripts/vault-sync.mjs`](scripts/vault-sync.mjs) | The sync bridge: indexing, draft export, and local state. |
| [`test/vault-sync.test.mjs`](test/vault-sync.test.mjs) | Offline test of reference import, draft creation, and repeat sync. |
| [`config/ovcli.example.json`](config/ovcli.example.json) | Minimal OpenViking CLI configuration example. |
| [`example-vault/`](example-vault/) | Obsidian-compatible demonstration structure with synthetic data. |

When changing the bridge, run `node --test` and add test cases using synthetic fixtures. Do not include service logs or live vault files in examples.

## Project status

| Capability | Evidence |
| --- | --- |
| Reference import, draft export, and repeat-sync deduplication | Verified in the offline integration test. |
| OpenViking retrieval and memory-to-draft flow | Previously smoke-tested in the original local setup with synthetic data. |
| Recall quality on real conversations | Not evaluated. |
| Feishu message delivery | Not verified and not included. |

**Potential next steps:** document the setup on a clean machine, add a dry-run mode, and test sync recovery after a partial failure. These are not shipping features.

## 中文简介

Knowledge Bridge 把「AI 可以参考什么」和「哪些内容值得成为正式笔记」分开。你把愿意共享的 Markdown 放进参考收件箱，OpenViking 负责检索，DeepSeek Harness 的 Chief 使用这些资料并沉淀记忆。Chief 接到新任务时，可以召回项目背景、历史决策和限制，据此做方案、回答或在授权范围内执行。任务中沉淀的新经验由同步脚本写入草稿箱；你审核后，再决定是否把它纳入正式知识库，以及是否提供给下一次任务。

三层的分工是：**Obsidian 管正式知识，OpenViking 管 Agent 可调用的上下文，DeepSeek Harness 管任务执行。** OpenViking 把资料、历史经验和技能放在同一个可检索的上下文体系里。Chief 接到任务会先召回相关内容，遇到细节再查原文；执行仍取决于 Harness 配好的工具和权限。任务结束后，符合条件的记忆回到草稿箱，人工确认后才会进入正式笔记。展示版做的是资料和草稿之间的连接，不会把整个 Vault 或技能库自动同步。

只想看系统怎么工作？直接运行 `node --test`。示例使用虚构资料，不需要模型密钥，也不会改动你的笔记。
