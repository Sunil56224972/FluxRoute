---
name: fluxroute-model-router
description: >-
  Dynamically analyzes prompts and mid-workflow execution steps to route tasks across
  Google Gemini, Anthropic Claude, OpenAI ChatGPT, OpenRouter, and local Ollama models
  with real-time notifications, manual approval gates, context handoff capsules, and
  live SQLite cost-savings telemetry. Use this skill when the user wants to optimize
  LLM model selection, save frontier model credits mid-workflow, delegate subtasks to
  cheaper or stronger models, configure automatic vs manual model switching, or view
  model routing telemetry.
---

# FluxRoute Smart Model Router Skill

FluxRoute prevents exhausting expensive frontier model quotas on routine mid-workflow steps while ensuring deep reasoning, architecture, and complex debugging tasks get frontier capability.

## Core Capabilities & MCP Tools

1. **Open Live Control Plane (`open_router_dashboard`)**:
   - Launches the interactive MCP App dashboard inline or in the side pane.
   - Allows live switching between **Notify + Manual Allow (`manual_ask`)**, **Real-Time Auto (`auto_switch`)**, **Notify Only (`notify_only`)**, and **Paused (`off`)**.
2. **Evaluate Prompt or Mid-Workflow Step (`analyze_workflow_step`)**:
   - Evaluates complexity (0–100), workflow phase (`architecture_design`, `deep_debugging`, `algorithmic_reasoning`, `security_audit`, `ui_frontend`, `long_context_synthesis`, `unit_testing_boilerplate`, `documentation_markdown`, `routine_boilerplate`), active model cost, and best target models across Gemini, Claude, ChatGPT/OpenAI, OpenRouter, and Ollama.
   - Pass `triggerNotification: true` to fire an immediate OS desktop / webhook alert when a switch is warranted.
3. **Execute Directly on Optimal Provider (`route_and_execute`)**:
   - Dispatches a prompt or mid-workflow sub-task directly to the optimal configured provider API (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `XAI_API_KEY`, `GROQ_API_KEY`, or local `Ollama`), recording exact token counts and realized USD savings in SQLite.
4. **Seamless Mid-Workflow Handoff (`create_handoff_capsule`)**:
   - Builds a compact Markdown Context Handoff Capsule from live `git status`, modified files, and completed trajectory steps so switching models mid-task avoids re-sending massive raw conversation history.
5. **Sync Live Pricing & Configure Policy (`sync_live_models`, `configure_router_policy`, `get_router_telemetry`)**:
   - Syncs live model metadata and per-token pricing directly from OpenRouter + local Ollama with zero hardcoded fake metrics.

## Standard Mid-Workflow Procedure

1. **Before Starting a Multi-Phase Request**:
   - Structure your `update_steps` checklist so complex design/debugging steps are distinct from routine boilerplate, test-stub, or documentation steps.
2. **When Transitioning from Hard Phase → Easy Phase**:
   - FluxRoute's `PreToolUse` / `PreInvocation` hook automatically detects the phase drop in real time and notifies the user (or prompts for manual allow in `manual_ask` mode).
   - If the user asks to offload or switch:
     - If provider API keys or Ollama are active (`get_router_telemetry`), run the routine generation via `route_and_execute` (passing `baselineModel` set to your current model).
     - Otherwise, call `create_handoff_capsule` so the user can switch their IDE model dropdown and continue in one message with minimal token overhead.
3. **When Hitting Consecutive Errors on a Lightweight Model**:
   - Call `analyze_workflow_step` with `recentErrors` set to the failure streak to verify whether escalating to Claude Opus/Sonnet, OpenAI o3/GPT-4.1, or Gemini Pro is recommended, then generate a `create_handoff_capsule` containing the failure summary.

For multi-client setup details (ChatGPT Streamable HTTP `/mcp`, Claude Desktop/Code, Cursor, and VS Code), read [references/multi-llm-setup.md](./references/multi-llm-setup.md).
