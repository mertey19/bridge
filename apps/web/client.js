const $ = (id) => document.getElementById(id)
let session
$('go').onclick = async () => {
  $('go').disabled = true
  try {
    if (!session) {
      const response = await fetch('/login', {
        method: 'POST',
        body: JSON.stringify({ token: $('token').value }),
      })
      if (!response.ok) throw Error()
      session = await response.json()
      $('token').value = ''
      $('token').hidden = true
      $('file').hidden = session.scope !== 'upload'
      $('go').textContent = session.scope === 'upload' ? 'Gönder' : 'İndir'
      $('info').textContent = 'Tek dosya · 2 dakika'
    } else {
      const file = $('file').files[0]
      if (!file && session.scope === 'upload') return
      const response = await fetch('/' + session.scope, {
        method: 'POST',
        headers: { 'X-CSRF': session.csrf, 'X-Name': encodeURIComponent(file?.name || '') },
        body: file || null,
      })
      if (!response.ok) throw Error()
      if (session.scope === 'download') {
        const downloadLink = document.createElement('a')
        downloadLink.href = URL.createObjectURL(await response.blob())
        downloadLink.download = decodeURIComponent(
          response.headers.get('Content-Disposition').split("''")[1],
        )
        downloadLink.click()
        setTimeout(() => URL.revokeObjectURL(downloadLink.href), 30000)
      }
      $('info').textContent = session.scope === 'upload' ? 'Dosya kaydedildi.' : 'İndirme başladı.'
      $('go').hidden = $('file').hidden = true
    }
  } catch {
    $('info').textContent = 'İşlem başarısız. Kodu ve bağlantıyı kontrol et.'
  } finally {
    $('go').disabled = false
  }
}
