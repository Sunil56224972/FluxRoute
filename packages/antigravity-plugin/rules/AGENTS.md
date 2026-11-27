# FluxRoute Real-Time Model Routing Guidelines

FluxRoute monitors workflow phases in real time to prevent unnecessary credit burn on frontier models (such as Claude Opus, OpenAI o3/GPT-4.1, or Gemini Pro) and automatically escalate when lightweight models hit complex bugs or repeated tool failures.

## Mid-Workflow Model Routing Discipline

1. **Transition Awareness**: When decomposing a multi-step task with `update_steps`, separate high-complexity architectural or debugging phases from routine execution phases (such as boilerplate generation, unit test stubs, documentation, or formatting).
2. **Offloading Routine Phases on Frontier Models**: When running on a frontier model and entering a routine phase (`routine_boilerplate`, `unit_testing_boilerplate`, `documentation_markdown`, `formatting_and_ops`), prefer delegating bulk generation via FluxRoute's `route_and_execute` MCP tool (when provider keys or local Ollama are configured) or a lightweight `flash` subagent, or offer a clean `create_handoff_capsule` if the user wants to switch the primary chat model.
3. **Dashboard & Telemetry Requests**: Whenever the user asks to inspect model routing, toggle between `manual_ask`, `auto_switch`, or `notify_only`, check live token pricing, or see saved credits, call `open_router_dashboard` or `get_router_telemetry`.
