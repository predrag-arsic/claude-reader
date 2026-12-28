# Chat Reader for Claude

Reads the Claude conversation aloud, both sides, from the first message to the last.

## Install
At `chrome://extensions`, turn on **Developer mode** and leave it on, click **Load unpacked** and choose this folder. Chrome 116 or newer is needed.

## Use
- Click the round button at the lower right of claude.ai to open the player. Drag the panel by its title; it remembers its place.
- **Read the whole chat** reads from the first message. **From here** reads from the first passage on screen. **Last reply** reads the newest reply.
- While reading, use the controls to pause, move between passages and messages, change speed, or stop.
- Right-click a paragraph and choose **Read aloud from here**.

## Voices
English is read by **Heart**, a natural voice that comes with the extension; **Michael** is the other one. They run on your computer. The first sentence takes a few seconds while the voice loads. Other languages use the voices of your computer. Change voices under Settings.

## Shortcuts
| Shortcut | Action |
|---|---|
| Alt+Shift+R | Play or pause |
| Alt+Shift+Period | Next passage |
| Alt+Shift+Comma | Previous passage |
| Alt+Shift+S | Stop |

You can change these at `chrome://extensions/shortcuts`.

## Privacy
Nothing is sent anywhere. The reader works on the page and uses the voices that come with it or are installed on your computer.
An online voice sends the text to its provider. It is used only when you pick it under Settings, and the list says "online: text is sent to the voice provider".

## When nothing is read
- **"No messages found"**: open a chat, then try again.
- **"Press play once to allow sound"**: the browser blocks speech until you click.
- **"No voice is installed"**: install a voice for that language in your system settings, then pick it under Settings.
- **Claude changed its page**: open Settings and choose **Copy page report**, then send the report with your bug description. It holds the page structure and no chat text.
- **"The voice did not start"**: press play again, or pick another voice under Settings.
