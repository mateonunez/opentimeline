# Share to Timeline for Chrome

A local, unpacked Chrome extension that starts an OpenTimeline post from wherever you are ([ADR 0061](../../docs/adr/0061-chrome-extension.md)). It opens your Timeline's `/share` with what you chose; Timeline puts it in your For you draft, and nothing is published until you choose **Post**.

- **Toolbar button or Alt+Shift+T:** the page's title, description and address, plus any text you selected as a quote that links to that passage.
- **Alt+Shift+S:** the same, with a screenshot of what you see.
- **Right-click:** share the page, a screenshot, a selection, a link, or an image's address.

If the page is already on Timeline, the draft lists those stories with **Reply there**. It holds no credentials and makes no requests of its own: your signed-in Timeline tab collects the screenshot and does the rest ([ADR 0063](../../docs/adr/0063-capture-details.md)). Screenshots work when Timeline runs at `127.0.0.1` or `localhost`.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select this `apps/extension` folder.
3. Pin **Share to Timeline** to the toolbar. If your Timeline is not at `http://127.0.0.1:4430`, set its address in the extension's **Options**.

Shortcuts can be changed at `chrome://extensions/shortcuts`. After a `git pull`, press the reload button on the extension's card in `chrome://extensions`.
