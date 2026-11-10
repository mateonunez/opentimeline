import { defaultOrigin, pageDetails, quoted, sharedFrom, shareUrl } from './share-url.js'

const menus = [
  { id: 'share-page', title: 'Share this page to Timeline', contexts: ['page'] },
  { id: 'share-screenshot', title: 'Share a screenshot to Timeline', contexts: ['page', 'image', 'selection'] },
  { id: 'share-selection', title: 'Share selection to Timeline', contexts: ['selection'] },
  { id: 'share-link', title: 'Share link to Timeline', contexts: ['link'] },
  { id: 'share-image', title: 'Share image link to Timeline', contexts: ['image'] },
]

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const menu of menus) chrome.contextMenus.create(menu)
  })
})

async function open(shared) {
  const { origin = defaultOrigin } = await chrome.storage.sync.get('origin')
  const url = shareUrl(origin, shared)
  if (url) await chrome.tabs.create({ url })
  else await chrome.runtime.openOptionsPage()
}

/** The page's selection, title and description; pages the extension may not read (chrome://) share what the tab says. */
async function details(tab) {
  try {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageDetails })
    if (result?.result) return result.result
  } catch {}
  return { text: '', title: tab.title ?? '', description: '' }
}

// The toolbar button and Alt+Shift+T share the page and whatever is selected on it.
async function sharePage(tab) {
  const page = await details(tab)
  await open(quoted({ ...page, url: tab.url ?? '' }))
}

/**
 * Alt+Shift+S and the menu: the visible part of the tab as a picture. It waits in this browser session until the
 * Timeline page that opens collects it (ADR 0063), so the image is uploaded with your own signed-in session.
 */
async function shareScreenshot(tab) {
  let image = ''
  try {
    image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 90 })
  } catch {}
  const page = await details(tab)
  if (image) await chrome.storage.session.set({ capture: { image, title: page.title, at: Date.now() } })
  await open({ ...quoted({ ...page, url: tab.url ?? '' }), capture: image ? chrome.runtime.id : '' })
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'share-screenshot') return void shareScreenshot(tab)
  const shared = sharedFrom(info, tab)
  if (info.menuItemId === 'share-page' || info.menuItemId === 'share-selection') {
    const page = await details(tab)
    shared.title = page.title || shared.title
    shared.description = page.description
  }
  void open(shared)
})
chrome.action.onClicked.addListener((tab) => void sharePage(tab))
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'share-screenshot' && tab) void shareScreenshot(tab)
})

// Only Timeline pages on this computer may ask (manifest externally_connectable); a screenshot is handed over once.
chrome.runtime.onMessageExternal.addListener((message, _sender, respond) => {
  if (message?.type !== 'timeline:capture') return false
  chrome.storage.session.get('capture').then(async ({ capture }) => {
    await chrome.storage.session.remove('capture')
    respond(capture && Date.now() - capture.at < 10 * 60 * 1000 ? { image: capture.image, title: capture.title } : {})
  })
  return true
})
