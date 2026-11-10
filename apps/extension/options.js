import { defaultOrigin, shareUrl } from './share-url.js'

const input = document.getElementById('origin')
const status = document.getElementById('status')
chrome.storage.sync.get('origin').then(({ origin = defaultOrigin }) => {
  input.value = origin
})
document.getElementById('settings').addEventListener('submit', async (event) => {
  event.preventDefault()
  if (!shareUrl(input.value)) {
    status.textContent = 'Use an http or https address, such as http://127.0.0.1:4430.'
    return
  }
  const origin = new URL(input.value).origin
  await chrome.storage.sync.set({ origin })
  input.value = origin
  status.textContent = `Saved. Shares open ${origin}.`
})
