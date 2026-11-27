# Multi-LLM & Multi-Client Setup Reference

FluxRoute uses one shared SQLite ledger (`~/.fluxroute/fluxroute.sqlite` or `PLUGIN_DATA`) across every connected AI client.

## 1. Supported LLM Providers for Direct Execution (`route_and_execute`)

Set environment variables or store keys via `configure_router_policy`:

| Provider | Environment Variable | Live Endpoint |
| :--- | :--- | :--- |
| Google Gemini | `GEMINI_API_KEY` or `GOOGLE_API_KEY` | `https://generativelanguage.googleapis.com/v1beta` |
| Anthropic Claude | `ANTHROPIC_API_KEY` | `https://api.anthropic.com/v1/messages` |
| OpenAI / ChatGPT | `OPENAI_API_KEY` | `https://api.openai.com/v1/chat/completions` |
| OpenRouter (300+ LLMs) | `OPENROUTER_API_KEY` | `https://openrouter.ai/api/v1/chat/completions` |
| DeepSeek | `DEEPSEEK_API_KEY` | `https://api.deepseek.com/v1/chat/completions` |
| xAI Grok | `XAI_API_KEY` | `https://api.x.ai/v1/chat/completions` |
| Groq | `GROQ_API_KEY` | `https://api.groq.com/openai/v1/chat/completions` |
| Ollama (Local Free) | *(auto-detected)* | `http://127.0.0.1:11434` |

## 2. Connecting External Clients

### Antigravity (Plugin Auto-Discovery)
Installed automatically in `~/.gemini/config/plugins/fluxroute/` and `.agents/plugins/fluxroute/`. Includes `mcp_config.json`, `hooks.json`, `rules/AGENTS.md`, `skills/fluxroute-model-router/SKILL.md`, and the Side-Pane MCP App (`FluxRoute Router`).

### ChatGPT Desktop / Remote Streamable HTTP MCP
Start the Streamable HTTP MCP server:
```bash
node packages/antigravity-plugin/bin/fluxroute-cli.mjs --http --port 4789
```
Point ChatGPT's MCP connector (or tunnel) at `http://127.0.0.1:4789/mcp` (health check: `http://127.0.0.1:4789/healthz`).

### Claude Desktop / Cursor / Windsurf / Cline (`mcp_config.json`)
```json
{
  "mcpServers": {
    "fluxroute": {
      "command": "node",
      "args": ["--no-warnings", "/absolute/path/to/bin/fluxroute-cli.mjs"]
    }
  }
}
```
