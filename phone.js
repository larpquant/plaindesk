const pair = document.querySelector('#pair'), ask = document.querySelector('#ask'), output = document.querySelector('[role=status]')
let token
for (const form of [pair, ask]) form.onsubmit = async event => {
  event.preventDefault()
  const [field, code] = form.elements, button = form.querySelector('button')
  const data = form === pair ? {name:field.value,code:code.value.trim()} : {prompt:field.value}
  if (form === pair) code.value = ''
  button.disabled = true
  output.textContent = 'Waiting…'
  try {
    const headers = {'Content-Type':'application/json'}
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch('/'+form.id,{method:'POST',redirect:'error',headers,body:JSON.stringify(data)})
    if (!response.ok) throw Error()
    const result = await response.json()
    if (form === pair) {
      token = result.token
      pair.hidden = true
      ask.hidden = false
      ask.elements[0].focus()
    }
    output.textContent = result.answer || 'Paired.'
  } catch { output.textContent = form === pair ? 'Check the code and try again.' : 'Check access and model availability on the computer, then try again.' }
  finally { button.disabled = false }
}
