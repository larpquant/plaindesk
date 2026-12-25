const presets = {
  OpenAI: 'https://api.openai.com/v1',
  Anthropic: 'https://api.anthropic.com/v1',
  OpenRouter: 'https://openrouter.ai/api/v1',
  DeepSeek: 'https://api.deepseek.com/v1',
  'LM Studio': 'http://127.0.0.1:1234/v1',
  xAI: 'https://api.x.ai/v1',
  Moonshot: 'https://api.moonshot.ai/v1',
  'SiliconFlow global': 'https://api.siliconflow.com/v1',
  'SiliconFlow China': 'https://api.siliconflow.cn/v1',
  DashScope: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  Zhipu: 'https://open.bigmodel.cn/api/paas/v4',
  ModelScope: 'https://api-inference.modelscope.cn/v1',
  StepFun: 'https://api.stepfun.com/v1',
  Novita: 'https://api.novita.ai/v3/openai',
  Ark: 'https://ark.cn-beijing.volces.com/api/v3',
  MiniMax: 'https://api.minimax.io/v1',
  Custom: ''
}

export async function request(action, service = 'compatible') {
  const response = await fetch('/api/' + service, { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Plaindesk':'1' }, body:JSON.stringify(action) })
  const body = await response.json()
  if (!response.ok) throw Error(body.error || 'Connection failed.')
  return body
}

export function configureProvider(root) {
  root.innerHTML = '<p>Off until you save a key. Requests can cost money. Once saved, its models are in the model menu of Chat, under More. The service receives the messages of those chats, and in Agent mode also the files it reads. Check the address with your provider. Never put keys in the address.</p>' +
    '<button id="load-service">Check saved connection</button><p role="status"></p><button hidden id="forget-service">Remove from Keychain</button>' +
    '<form class="schedule-editor" id="service-models" hidden autocomplete="off"><label>Models in the chat menu, one on each line<textarea name="models" rows="4" spellcheck="false"></textarea></label>' +
    '<label hidden>Add one the service offers<input list="service-offers" name="offer" placeholder="Type to search"><datalist id="service-offers"></datalist></label>' +
    '<div><button type="button" id="service-list">Get the list from the service</button> <button>Save models</button></div></form>' +
    '<form class="schedule-editor" autocomplete="off"><label>Preset<select name="preset"></select></label>' +
    '<label>API format<select name="kind"><option value="openai">OpenAI compatible</option><option value="anthropic">Anthropic compatible</option></select></label>' +
    '<label>Base address including version<input name="base" type="url" maxlength="240" required></label>' +
    '<label>Model ID<input name="model" required maxlength="180"></label><label>API key<input name="key" type="password" autocomplete="new-password" required maxlength="1500"></label>' +
    '<button>Save and enable</button></form>'
  const form = root.querySelector('form:not(#service-models)'), list = root.querySelector('#service-models'), status = root.querySelector('[role=status]')
  const { preset, kind, base, key } = form.elements, remove = root.querySelector('#forget-service')
  for (const label of Object.keys(presets)) preset.add(new Option(label, label))
  preset.onchange = () => {
    base.value = presets[preset.value]
    kind.value = preset.value === 'Anthropic' ? 'anthropic' : 'openai'
    key.value = ''
  }
  preset.onchange()
  base.oninput = () => { preset.value = 'Custom'; key.value = '' }
  async function update(action) {
    try {
      const config = await request(action)
      remove.hidden = !config.id
      list.hidden = !config.id
      if (config.id) list.elements.models.value = (config.models || [config.model]).join('\n')
      status.textContent = config.id ? 'Connected to ' + config.base + '. Pick its models in Chat: open the model menu, then More.' : 'No saved connection.'
    } catch (error) { status.textContent = error.message }
  }
  root.querySelector('#load-service').onclick = () => update({ op:'status' })
  remove.onclick = () => { if (confirm('Remove this connection and its saved key?')) update({ op:'remove' }) }
  form.onsubmit = async event => {
    event.preventDefault()
    if (!confirm('Replace any saved service and allow paid requests to ' + base.value + '? The key goes in macOS Keychain.')) return
    const action = Object.fromEntries(new FormData(form))
    key.value = ''
    await update({ op:'save', ...action, consent:true })
    update({ op:'status' })
  }
  const say = text => { status.textContent = text }
  root.querySelector('#service-list').onclick = async event => {
    event.target.disabled = true
    say('Asking the service…')
    try {
      const { offers } = await request({ op:'offers' })
      list.querySelector('datalist').replaceChildren(...offers.map(name => new Option(name, name)))
      list.elements.offer.parentElement.hidden = !offers.length
      say(offers.length ? offers.length + ' models found. Type in the box to find one.' : 'The service gave no list. Write the model names yourself.')
    } catch { say('The service gave no list. Write the model names yourself.') }
    finally { event.target.disabled = false }
  }
  // Choosing a name adds it as a line.
  list.elements.offer.oninput = event => {
    const name = event.target.value, box = list.elements.models
    if (![...list.querySelectorAll('datalist option')].some(o => o.value === name)) return
    if (!box.value.split('\n').includes(name)) box.value = (box.value.trim() + '\n' + name).trim()
    event.target.value = ''
  }
  list.onsubmit = async event => {
    event.preventDefault()
    try {
      const { models } = await request({ op:'models', models:list.elements.models.value.split('\n').map(name => name.trim()).filter(Boolean) })
      list.elements.models.value = models.join('\n')
      say(models.length + (models.length === 1 ? ' model is' : ' models are') + ' in the chat menu.')
    } catch (error) { say(error.message) }
  }
}

export async function connectedChat() {
  const dialog = document.createElement('dialog')
  dialog.className = 'assistant-picker documents'
  dialog.innerHTML = '<h2>Connected chat</h2><p role="status">Checking Keychain…</p><section aria-live="polite"></section><label>Message<textarea rows="4"></textarea></label><div><button id="end-chat">Close</button><button id="stop-service" hidden>Stop</button><button id="send-service" disabled>Send</button></div>'
  const find = selector => dialog.querySelector(selector)
  const status = find('p'), log = find('section'), input = find('textarea'), send = find('#send-service'), stop = find('#stop-service')
  const messages = []
  find('#end-chat').onclick = () => dialog.close()
  stop.onclick = () => request({ op:'stop' }).catch(() => { status.textContent = 'Could not stop this request.' })
  dialog.onclose = () => { if (!stop.hidden) stop.click(); dialog.remove() }
  document.body.append(dialog)
  dialog.showModal()
  let service
  try {
    service = await request({ op:'status' })
    if (!service.id) { status.textContent = 'Add a compatible service in Settings first.'; return }
  } catch (error) { status.textContent = error.message; return }
  if (service.kind === 'openai') pictureForm(service,dialog,input,send,stop,status)
  const notice = service.model + ' · ' + service.base + '. Paid requests may apply. Only this conversation is sent. Closing clears it.'
  status.textContent = notice
  send.disabled = false
  send.onclick = async () => {
    if (!input.value.trim()) return
    const user = { role:'user', content:input.value }
    input.disabled = send.disabled = true
    stop.hidden = false
    status.textContent = 'Waiting for ' + service.model + '…'
    try {
      const { answer } = await request({ op:'chat', id:service.id, messages:[...messages,user] })
      messages.push(user,{ role:'assistant', content:answer })
      const reply = document.createElement('pre')
      reply.textContent = 'You\n' + user.content + '\n\n' + service.model + '\n' + answer
      log.append(reply)
      input.value = ''
      status.textContent = notice
    } catch (error) { status.textContent = error.message }
    finally {
      input.disabled = send.disabled = false
      stop.hidden = true
      input.focus()
    }
  }
}

// `models` gives the local models known now. The page can be drawn before they are, so call what this returns when they change.
export function configureSharing(root, models, service) {
  const remote = service === 'remote'
  const warning = 'Paired people can use your local model while Plaindesk runs. Each question stands alone. No access to folders, commands or approvals. ' +
    (remote ? 'Opens an HTTPS port on the selected network. Use a trusted private network only. Compare the certificate fingerprint before entering the code. If you cannot verify it, stop.' :
      'The messaging service receives messages, replies and pairing codes. Use a private conversation with your own bot. Send the one-time code as your first message. The token goes in macOS Keychain. Turn off to erase it. Enter it again after restarting.')
  root.innerHTML = '<p></p><form hidden><label>Local model<select required></select></label>' +
    (remote ? '<label>Network address<select required></select></label>' : '<label>Bot token<input type="password" autocomplete="off" required></label>') +
    (!remote && service !== 'telegram' ? '<label>Private conversation ID<input name="channel" required></label><p>Use the ID of an existing direct chat with your bot. Allow it to read and send private messages. Slack checks once a minute.</p>' : '') +
    '<button>Turn on</button></form><pre role="status"></pre><div></div>'
  root.querySelector('p').textContent = warning
  const form = root.querySelector('form'), status = root.querySelector('pre'), controls = root.lastElementChild
  const [model, field] = form.elements
  let on = false
  function offer() {
    const names = models(), picked = model.value
    if (names.join('\n') === [...model.options].map(o=>o.value).join('\n')) return
    model.replaceChildren(...names.map(name=>new Option(name,name)))
    if (names.includes(picked)) model.value = picked
  }
  const button = (text, action) => {
    const el = document.createElement('button')
    el.textContent = text
    el.onclick = ()=>update(action)
    controls.append(el)
  }
  async function update(action) {
    controls.replaceChildren()
    form.hidden = true
    status.textContent = 'Checking…'
    try {
      const data = await request(action,service)
      on = Boolean(data.model)
      if (on) {
        status.textContent = 'On · '+data.model+'\n'+(data.url ? data.url+'\nCertificate SHA-256\n'+data.fingerprint+'\n' : '')+
          (data.code ? 'One-time code for five minutes\n'+data.code+'\n' : '')+(data.notice || '')+'\nPaired · '+data.devices.length
        button('Turn off',{op:'disable'})
        button('New code',{op:'code'})
        for (const device of data.devices) button('Remove '+device.name,{op:'remove',id:device.id})
      } else {
        if (!remote) button('Erase saved token',{op:'disable'})
        if (remote) field.replaceChildren(...data.addresses.map(ip=>new Option(ip,ip)))
        offer()
        form.hidden = !model.length || (remote && !field.length)
        status.textContent = !model.length ? 'Off. Start Ollama with a local model first.' : form.hidden ? 'Off. No private network found.' : 'Off.'
      }
    } catch (error) { status.textContent = error.message; button('Turn off',{op:'disable'}) }
    button('Refresh',{op:'status'})
  }
  form.onsubmit = event => {
    event.preventDefault()
    if (!confirm(warning)) return
    const action = {op:'enable',consent:true,model:model.value,[remote?'address':'token']:field.value}
    if (!remote) { action.channel = form.elements.channel?.value.trim(); field.value = '' }
    update(action)
  }
  update({op:'status'})
  return () => { if (!on) update({op:'status'}) }
}

function pictureForm(service, dialog, input, send, stop, status) {
  const options = document.createElement('details')
  options.innerHTML = '<summary>Make or edit pictures</summary><p>Use the message above as instructions. Only the instructions and optional picture go to the service. Use a non-interlaced RGB or RGBA PNG up to 4 MB and 2048 pixels per side. Remove private metadata first.</p><label>Image model<input maxlength="180"></label><label>Optional picture<input type="file" accept="image/png"></label><label>Number of results<select><option>1</option><option>2</option><option>3</option><option>4</option></select></label><button>Create pictures</button><section></section>'
  dialog.append(options)
  const [model,file] = options.querySelectorAll('input')
  const generate = options.querySelector('button'), gallery = options.querySelector('section')
  generate.onclick = async () => {
    if (send.disabled) return
    if (gallery.children.length >= 24) { status.textContent = 'Save your pictures and reopen the chat to make more.'; return }
    const prompt = input.value.trim(), item = file.files[0], count = Number(options.querySelector('select').value)
    if (!prompt || !model.value.trim()) { status.textContent = 'Enter instructions and an image model.'; return }
    if (item && item.size > 4194304) { status.textContent = 'Choose a PNG under 4 MB.'; return }
    if (!confirm('Send instructions'+(item?' and this picture':'')+' to '+service.base+' for '+count+' result(s)? Each can cost money.')) return
    generate.disabled = send.disabled = input.disabled = true
    status.textContent = 'Preparing pictures…'
    try {
      const source = item ? await new Promise((resolve,reject)=>{
        const reader = new FileReader()
        reader.onload = ()=>resolve(reader.result.split(',')[1])
        reader.onerror = ()=>reject(Error('Cannot read the picture.'))
        reader.readAsDataURL(item)
      }) : undefined
      if (!dialog.open) return
      stop.hidden = false
      const { images } = await request({op:'image',consent:true,id:service.id,model:model.value.trim(),prompt,count,source})
      stop.hidden = true
      for (const data of images) {
        const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}))
        const canvas = document.createElement('canvas')
        canvas.width = picture.width
        canvas.height = picture.height
        canvas.getContext('2d').drawImage(picture,0,0)
        picture.close()
        const button = document.createElement('button')
        button.textContent = 'Save PNG to Downloads'
        const filename = document.createElement('input')
        filename.placeholder = 'Picture name without extension'
        filename.setAttribute('aria-label', filename.placeholder)
        filename.maxLength = 60
        let id
        button.onclick = async () => {
          const name = id ? '' : filename.value.trim()
          if (!id && !name) return
          button.disabled = true
          try {
            if (id) { await request({op:'undo',id},'documents'); id = null; button.textContent = 'Save PNG to Downloads' }
            else { id = (await request({op:'save',name,format:'png',data},'documents')).id; button.textContent = 'Undo save' }
          } catch (error) { status.textContent = error.message }
          finally { button.disabled = false }
        }
        gallery.append(canvas,filename,button)
      }
      status.textContent = 'Review the pictures below. Closing clears unsaved results.'
    } catch (error) { status.textContent = error.message }
    finally { generate.disabled = send.disabled = input.disabled = false; stop.hidden = true }
  }
}
