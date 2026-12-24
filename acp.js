import { spawn } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

const clients = new Map([
  ['qwen',['--acp']], ['goose',['acp']], ['opencode',['acp']], ['vibe-acp',[]],
  ['kimi',['acp']], ['copilot',['--acp','--stdio']], ['auggie',['--acp']],
  ['openclaw',['acp']], ['droid',['exec','--output-format','acp']]
]);

export function installedACP(path = process.env.PATH) {
  const found = new Map();
  for (const [name,args] of clients) {
    for (const dir of path.split(delimiter).filter(isAbsolute)) {
      try {
        const file = realpathSync(join(dir,name));
        accessSync(file,constants.X_OK);
        if (!statSync(file).isFile()) continue;
        found.set(name,{file,args});
        break;
      } catch {}
    }
  }
  return found;
}

// Text only. No client filesystem, terminals, MCP, tool approvals or authentication.
export function acpSession(child, project, prompt, signal) {
  return new Promise((resolve,reject) => {
    let pending = 0, sessionId, answer = '', buffer = '', done = false, received = 0;
    const fail = () => finish(false);
    function finish(ok) {
      if (done) return;
      done = true;
      signal.removeEventListener('abort',fail);
      if (ok && answer.trim()) resolve({answer});
      else reject(Error('The agent stopped or does not support this text-only connection.'));
    }
    function send(data) { child.stdin.write(JSON.stringify({jsonrpc:'2.0',...data}) + '\n'); }
    const call = (method,params) => send({id:++pending,method,params});
    function handle(message) {
      const {id,result,method,params} = message;
      if (method === 'session/update' && sessionId && params.sessionId === sessionId) {
        const update = params.update;
        if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') answer += update.content.text;
        if (answer.length > 64000) fail();
      } else if (method && id !== undefined) {
        if (method === 'session/request_permission') send({ id,result:{outcome:{outcome:'cancelled'}} });
        else send({ id,error:{code:-32601,message:'Unavailable'} });
      } else if (!method && id === pending) {
        if (!result) return fail();
        if (id === 1 && result.protocolVersion === 1) call('session/new',{cwd:project,mcpServers:[]});
        else if (id === 2 && typeof result.sessionId === 'string' && result.sessionId) {
          sessionId = result.sessionId;
          call('session/prompt',{sessionId,prompt:[{type:'text',text:prompt}]});
        } else finish(id === 3 && result.stopReason === 'end_turn');
      }
    }
    child.once('error',fail);
    child.once('close',fail);
    child.stdin.on('error',fail);
    signal.addEventListener('abort',fail,{once:true});
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',data => {
      if ((received += data.length) > 2097152) return fail();
      buffer += data;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      try { for (const line of lines) if (!done && line.trim()) handle(JSON.parse(line)); }
      catch { fail(); }
    });
    call('initialize',{protocolVersion:1,clientCapabilities:{}});
  });
}

export function acpService(find = installedACP, launch = spawn) {
  let active;
  return async (action,projects) => {
    if (action.op === 'list') return { names:[...find().keys()] };
    if (action.op === 'stop') { active?.abort(); return {}; }
    const tool = find().get(action.name);
    if (!tool || active || action.op !== 'run' || action.consent !== true || !projects.includes(action.project) ||
        typeof action.prompt !== 'string' || !action.prompt.trim() || action.prompt.length > 16000)
      throw Error('Choose an installed tool, a folder and a short message.');
    const controller = new AbortController();
    active = controller;
    let child;
    try {
      const { HOME, PATH, LANG } = process.env;
      // Fail closed on hosts without the macOS sandbox. Block writes and new
      // child processes after the initial launch except the selected executable.
      const policy = '(version 1)(allow default)(deny file-write*)(deny process-exec)(allow process-exec (literal (param "PROGRAM")))';
      child = launch('/usr/bin/sandbox-exec',['-D','PROGRAM=' + tool.file,'-p',policy,tool.file,...tool.args],
        { cwd:action.project, detached:true, stdio:['pipe','pipe','ignore'], shell:false, env:{HOME,PATH,LANG} });
      return await acpSession(child,action.project,action.prompt,AbortSignal.any([controller.signal,AbortSignal.timeout(180000)]));
    } finally {
      if (child?.pid) try { process.kill(-child.pid,'SIGKILL'); } catch {}
      active = null;
    }
  };
}
