const elementById = (elementId) => document.getElementById(elementId)
let session
elementById('go').onclick = async () => {
  elementById('go').disabled = true
  try {
    if (!session) {
      const loginResponse = await fetch('/login', {
        method: 'POST',
        body: JSON.stringify({ token: elementById('token').value }),
      })
      if (!loginResponse.ok) throw Error()
      session = await loginResponse.json()
      elementById('token').value = ''
      elementById('token').hidden = true
      elementById('file').hidden = session.scope !== 'upload'
      elementById('go').textContent = session.scope === 'upload' ? 'Send' : 'Download'
      elementById('info').textContent = 'One file · 2 minutes'
    } else {
      const file = elementById('file').files[0]
      if (!file && session.scope === 'upload') return
      const transferResponse = await fetch('/' + session.scope, {
        method: 'POST',
        headers: { 'X-CSRF': session.csrf, 'X-Name': encodeURIComponent(file?.name || '') },
        body: file || null,
      })
      if (!transferResponse.ok) throw Error()
      if (session.scope === 'download') {
        const downloadLink = document.createElement('a')
        downloadLink.href = URL.createObjectURL(await transferResponse.blob())
        downloadLink.download = decodeURIComponent(
          transferResponse.headers.get('Content-Disposition').split("''")[1],
        )
        downloadLink.click()
        setTimeout(() => URL.revokeObjectURL(downloadLink.href), 30000)
      }
      elementById('info').textContent =
        session.scope === 'upload' ? 'File saved.' : 'Download started.'
      elementById('go').hidden = elementById('file').hidden = true
    }
  } catch {
    elementById('info').textContent = 'Check the code and your connection, then try again.'
  } finally {
    elementById('go').disabled = false
  }
}
