# AI Group Workbench

[中文](README.md) | English

A desktop AI group-chat workbench: you are the group owner, and the group members are AIs. You say a sentence, the AI manager breaks it into a workflow, assigns tasks to the members, and their outputs land automatically in local folders.

## Getting Started

**Easiest: double-click `qi-workbench.exe`** — no commands needed. Download the latest exe from [Releases](https://github.com/191qwq/ai-workbench/releases).

The portable build extracts to a temp folder on first launch (a few seconds), then the window appears. Session data and outputs are stored in `sessions\` **next to the exe** (they follow the exe wherever you put it); to use a different location, set the `QI_DATA_DIR` environment variable. Your API keys stay in `%APPDATA%\qi-workbench\config.json`, so they are preserved across updates.

For development (only when editing the code):

```bash
npm install
npm run dev
```

> If launching from inside some AI tools throws `electron.app is undefined`, clear the environment variable with `env -u ELECTRON_RUN_AS_NODE npm run dev` (Git Bash). A normal terminal does not need this.

## First-Time Setup

1. Click **⚙ Settings** in the top-right → **Model API** tab
2. Pick a preset (DeepSeek / OpenAI / Qwen / Kimi / local Ollama / Custom), then fill in Base URL, model name and API Key
3. Click **Test Connection** to verify
4. Switch to the **AI Members** tab: rename members, change avatars, edit personas, choose who is the manager, and assign an API to each AI
5. Save

API keys are stored only on your machine in `C:\Users\<you>\AppData\Roaming\qi-workbench\config.json` — never embedded in code or uploaded anywhere.

## How to Use

- **Manager mode**: just type a goal, e.g. "build me a login page". The manager first asks a short clarifying question about what you roughly want before doing anything; once you reply, it merges your goal + clarification into a workflow and assigns tasks.
- **Direct assign mode**: click **@ Select Members** below the input, tick the AIs you want, and write your instruction — dispatched straight to them.
- **Stop anytime**: while AIs are working, the send button turns into a square stop button; click it to abort the current model call and stop remaining tasks (like WorkBuddy). When idle, it is an up-arrow send icon.
- **Chat stays chat**: purely conversational requests like "say hi, everyone", "share your take", or "introduce yourself" are split into multiple AIs speaking in the group — no code, docs, or artifact files are generated. Files are only produced when you explicitly ask to write/generate/create one.
- AIs @ each other to communicate; task cards can be opened to inspect details, edit instructions, reassign, or rerun.

## Interface Settings

- **File → Settings…** (or `Ctrl+,`): opens Settings with three tabs — **Model API / AI Members / Appearance**.
- **Appearance**: switch between dark / light theme; pick a background image from a local folder (copied into the config dir, applied instantly); choose fit mode — **Contain / Cover / Stretch**.
- **Title bar dots**: red = close, yellow = minimize, green = maximize / restore.
- **Session right-click**: "Open Session Folder" or "Delete Session" (with confirmation).
- **Member right-click**: "Edit Member" (jumps straight to that member) or "Delete Member" (with confirmation; deleting the manager auto-reassigns it).
- **Input box**: no resize handle; a scrollbar appears on the right when text overflows.
- **Collaboration Trace**: the right panel's Trace section shows, in chronological order, who assigned to whom / dependencies, plus the AIs' conversation while working.
- **Artifact cards**: when a workflow finishes, outputs are summarized as file cards (icon + filename + size), clickable to open.
- **Right-panel collapsibles**: click any of **Workflow / Collaboration Trace / Artifacts / Resources** headers to collapse or expand that section ( ▾ / ▸ ).

## Where Outputs Go

Each session automatically creates a folder:

```
<exe-dir>\sessions\<session-id>\
├── artifacts\       output files (everything the AIs generate)
├── shared\          shared resource library, readable by all
└── private\<AI>\    private workspace per AI
```

> The data root defaults to the exe's directory and can be overridden with the `QI_DATA_DIR` environment variable.

Click an artifact name in the right panel to open the file, or 📁 to open the artifacts folder.

## How AIs Write Files

The worker persona defines an artifact protocol — to write a file, the AI outputs:

```
<<<FILE:filename.ext>>>
file content
<<<END>>>
```

The main process parses these markers, writes the files into `artifacts`, and announces them in the group.

## Tech Stack

Electron + Vue 3 + TypeScript + electron-vite. AI calls use the OpenAI-compatible format, so any compatible model provider works.

## Commands

- `npm run dev` — start in development mode
- `npm run build` — production build
- `npm run typecheck` — type check
- `npm run dist` — rebuild the exe (~2 min; uses the local Electron binary and a domestic mirror to avoid GitHub download timeouts)

## License

[MIT](LICENSE)
