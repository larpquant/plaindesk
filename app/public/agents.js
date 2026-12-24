// Other AI agents you can talk to in Chat once they are installed. They read the chosen folder and never change it.
// Each speaks the Agent Client Protocol; acp.js knows how to start them.
export const otherAgents = [
  { id: 'hermes', name: 'Hermes', site: 'https://hermes-agent.nousresearch.com/docs' },
  { id: 'openclaw', name: 'OpenClaw', site: 'https://docs.openclaw.ai', note: 'Works through its own background service, with the permissions you gave it there.' },
  { id: 'opencode', name: 'OpenCode', site: 'https://opencode.ai/docs' },
  { id: 'goose', name: 'Goose', site: 'https://block.github.io/goose' },
  { id: 'qwen', name: 'Qwen Code', site: 'https://github.com/QwenLM/qwen-code' },
  { id: 'kimi', name: 'Kimi', site: 'https://github.com/MoonshotAI/kimi-cli' },
  { id: 'copilot', name: 'Copilot', site: 'https://docs.github.com/copilot/how-tos/copilot-cli' },
  { id: 'droid', name: 'Droid', site: 'https://docs.factory.ai' },
  { id: 'auggie', name: 'Augment', site: 'https://docs.augmentcode.com' },
  { id: 'vibe', name: 'Mistral Vibe', site: 'https://github.com/mistralai/mistral-vibe' }
]
export const otherIds = otherAgents.map(a => a.id)
export const isOther = id => otherIds.includes(id)
