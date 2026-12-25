// Sends each chat to the right place. Claude Code, Codex and the other tools have their own agent (runner.js, agent.js).
// A local Ollama model and the service saved with your key use Plaindesk's own (builtin.js).
import { runBuiltin } from './builtin.js';
import { localTurn } from './runner.js';

export function engines({ runAgent, runSession, service, local = localTurn }) {
  return {
    async runAgent(args) {
      if (args.agent !== 'service') return runAgent(args);
      const { text, tokens } = await service.turn({ cloudModel: args.cloudModel, messages: args.messages || [{ role: 'user', content: args.prompt }], signal: args.signal, onText: args.onText });
      if (Number.isFinite(tokens)) args.onUsage?.({ tokens });
      if (!text.trim()) throw Error('The service gave an empty answer. Try again, or pick another model.');
      return text;
    },
    async runSession(args) {
      const { agent, model, cloudModel, project, messages, signal, onText, onStep, onAsk, onUsage } = args;
      if (!['ollama', 'service'].includes(agent)) return runSession(args);
      return runBuiltin({ project, messages, signal, onText, onStep, onAsk, onUsage, room: agent === 'ollama' ? 30000 : 240000,
        think: part => agent === 'ollama' ? local({ model, ...part }) : service.turn({ cloudModel, ...part }) });
    }
  };
}
