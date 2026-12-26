# Sotto panel (Windows desktop app)

A small floating window that shows Sotto while you are on a call. Windows keeps
this window out of screen captures, so the person you share your screen with
does not see the answers.

## Run it

```
cd desktop
npm install
npm start
```

The window opens at 470×620, on top of other windows, with no title bar. Sign in
to Sotto once inside it; the login is remembered.

## Keys

| Keys | What it does |
| --- | --- |
| `Ctrl+Shift+H` | Hide or show the panel |
| `Ctrl+Shift+P` | Turn capture hiding off or on (the amber dot means it is off) |
| `Ctrl+Shift+Q` | Quit |

The panel also has three buttons in its own bar: hide, capture-hiding toggle,
close. Drag the panel by that bar.

## Sound

When a call page asks to share your screen, the app answers for you and takes
the sound of your first screen (Windows "loopback"). The video is thrown away.
Your microphone is captured as usual. This is how the panel hears the
interviewer without a tab picker.

## What actually hides the panel

`setContentProtection(true)` in `main.js` uses the Windows call
`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`. Windows then leaves the
window out of DXGI and Windows Graphics Capture frames.

It works for screen shares that use those Windows capture paths: Chrome, Edge,
Teams and Zoom do.

It does **not** work in these cases:

- Windows 10 before version 2004. On older Windows the window becomes a black
  rectangle instead of disappearing, which is an obvious tell.
- A camera pointed at the screen. Nothing in software can hide from that.
- Captures that do not use the Windows capture path, such as a capture card.

Some interview platforms detect extra windows by process name or by the list of
open windows. This app does not try to hide itself from those checks.

Do not describe this feature as "undetectable" on the website. It hides the
panel from a screen share; that is all it does.
