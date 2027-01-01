---
title: Recording with MiniVidCut
---

# Record

Record your screen, your cameras and your microphones together, on your own PC, and get one
file you can edit straight away. The **Video** and **Audio** tabs list every camera, screen and
microphone the computer can see, and **Live** streams the same picture to YouTube, Twitch and others.

Recording and editing happen locally. Phone pairing uses a connection service, and a live stream goes
only to the links you paste. No account is needed.

## Windows

Enable camera and microphone access for desktop apps in Windows privacy settings.
Select a window or display in the system picker. To keep MiniVidCut out of display
recordings, enable **Hide MiniVidCut from recordings** before you start.

## macOS

Camera and microphone capture require macOS 11 or later. Allow access in Privacy & Security
and reconnect the source after granting permission. Screen sharing requires macOS 12.3
or later. System audio requires macOS 13 or later. If the screen picker cannot open,
enable screen recording for MiniVidCut, then quit and reopen the app.

## Linux

Camera capture uses V4L2. Audio capture and monitoring use the GStreamer PulseAudio
plugin, which also works with the PipeWire PulseAudio service. For screen sharing,
install the GStreamer PipeWire plugin and a ScreenCast portal for your desktop.
The desktop chooser controls what is shared. MiniVidCut and notifications can appear
in a shared display. Share a window to limit what viewers see.

A webcam that sends JPEG pictures is read that way when its raw pictures would be slower, as most
are at 1080p. System audio and the monitor follow the output chosen in the system's sound settings.
The screen stays awake during a take when the desktop offers the ScreenSaver or logind service.

## Check recording

In **Settings → About**, run **Recording check**. It encodes and decodes a five-second
test file, then removes it. Select the optional device check to open each camera and
microphone briefly. No camera or microphone samples are saved. Review the report
before copying it or opening a public GitHub issue draft. Include what you tried and
what happened, and remove any details you prefer to keep private.

## What you can record

- Up to four pictures at once: cameras, single windows, or whole displays.
- Any number of microphones, plus the sound your computer is playing.
- Part of a screen, or part of a camera, instead of the whole thing.
- Landscape or portrait, up to 4K or 8K where your encoder and your sources allow it.

On Windows and macOS, you can hide MiniVidCut from display recordings in recording settings.

## Only the windows you choose

On Windows, **Add → Windows…** lists the open windows with a small picture of each. Tick the
ones to share, such as your editor, a browser and a terminal, and each becomes its own
picture in the layout. With two or more, the first one ticked takes the main place and the
others sit beside it. Everything else stays out of the video, notifications and chat
included: each window is recorded from its own pixels, so a window on top of it never shows.

**Follow my focus** is on by default. Click into a shared window and it moves to the main
place. Click into any other window, such as your speaker notes, and the video stays on the
last shared window while the studio says *Staying on …*. Clicking in MiniVidCut itself never
moves anything. Quick Alt+Tab trips through several windows move the picture once, to where
you land. Turn it off under Video to arrange the windows by hand.

- Windows count towards the four pictures, cameras included.
- A minimized window keeps its last picture in the video until you restore it, and its row in the
  source list says so.
- A window that is minimized, frozen or draws itself with the graphics card shows its app's icon
  in the list instead of a picture.
- Protected video, such as some streaming sites, records as black. That is Windows' rule.
- A window that runs as administrator can only be shared when MiniVidCut runs as administrator too.
- Windows mode (several chosen windows at once, following the one in front) works on Windows and on a Mac, where it needs Screen Recording permission. The Mac side is checked only by the build, not on a Mac. It works in a Linux X11 session too. In a Wayland session no app may list or follow windows, so there you tick several in the desktop's own chooser, under **Screen or window**, on desktops that allow it.

## A phone as a camera

A phone can be one of those pictures, with nothing to install on it. Put both devices on
the same Wi-Fi, choose **Add → Phone camera**, and scan the code with the phone's camera.
If the phone cannot scan, open the address shown beside it and enter the six digits.
Only ever use a code shown on your own computer. Tap **Start camera** on the page that
opens and allow it the camera. Use Safari on an iPhone or Chrome on Android if the browser
built into another app will not open one.

Keep that page open and the phone unlocked while you record. **Flip camera** swaps the front
and back cameras, and the page shows a recording light whenever the computer is recording. The
page shows the whole picture with nothing over it; the buttons are below it, or beside it when
you hold the phone sideways. The
tile behaves like any other picture: crop it, position it, mirror it, give it a look. The
frame rate is the one set on the computer.

**Which way up.** Hold the phone upright for a tall picture or sideways for a wide one. You can
turn it at any time, even while recording, and the picture follows. The page tells you when
turning the phone would fill its place better. If the picture is still the wrong way up, choose
**Rotate** beside Zoom in the panel on the right, or right-click the picture and choose
**Rotate right**. Rotate works for every camera and screen, and a camera stays turned the next
time you use it.

**The phone's microphone** is off until you tap **Unmute mic** on the phone. The first time, the
phone asks for permission. Its sound then appears in the **Audio** tab as its own microphone, with
a level, a volume and the same clean-up as any other. Muting it, or losing the phone, leaves
silence and never stops a recording. It counts as one of the four sounds a recording can hold.

**Quality** on the phone is **720p** to begin with. Choose a larger size for more detail, or **Best
this camera has** for the largest picture the camera can give, up to 4K. **Match the recording**
sends what the layout needs. Choose a smaller size if the phone grows warm. When the phone, the
Wi-Fi or the computer cannot keep up, the size drops a step by itself and the phone says so. A
camera that only gives a small picture still works. It just looks softer.

You can pair more than one phone, up to the four pictures a layout holds, which is enough
for a multi-camera shoot with no cameras in it. On **Best**, one phone may send up to 4K and two up
to 1440p. Three or four send up to 1080p each, or more when one of them needs it to fill its place.
On **Best** or **Match the recording**, a phone hidden from the picture sends only a thumbnail. While a recording is running,
rearranging the layout never asks a phone for less, so it cannot soften what is already being
written.

Tap **Stop camera**, or remove the source here, to disconnect. Hiding the tile, switching
tabs, or stopping the take all leave the camera connected.

To type instead of scanning, open
[↗](https://minividcut.zionstack.com/phone/) **minividcut.zionstack.com/phone** on the phone
and enter the six digits. The pairing service holds the pairing key for two minutes so the digits
work, so never pass either code on. Choose **New code** when they expire.

The picture, and the sound if you unmute it, travel straight from the phone to this computer,
encrypted, across your own network. The pairing service only passes the two devices' connection details: it never
sees or hears any of it, and there is no relay to fall back on. The phone has to send H.264 and
share a private IPv4 network with the computer. See [↗](privacy) **Privacy**.

If no picture ever arrives, the network is usually the reason: leave guest Wi-Fi, turn off
a VPN, or use the phone's own hotspot. On a network you trust, allow MiniVidCut through
Windows Firewall for private networks, and leave the public ones unticked.

A phone that locks, or takes a call, stops sending. Open the page again, or choose
**Reconnect** for a fresh code. While a phone is away its tile goes blank and the recording
carries on. MiniVidCut waits a little longer before drawing each frame while a phone is in
the picture, so that what it sends lands level with everything else; what you hear in your
headphones is unaffected. Lower the size or the frame rate if the phone grows hot.

## Arranging the picture

Six layouts cover the usual shapes. They are the small drawings under the preview; point at one
to see its name. **Arrange**, beside them, lets you drag and resize each picture, round it into a
circle, or send it behind another. In a small window the buttons show only their icons.

**Crop & position** is open under each source. Zoom in, then drag the picture inside its
tile to choose what is shown, or nudge it with the arrow keys. Hold Shift while dragging
to move it more finely. Every value beside a slider can be typed in exactly.

Each camera has its own colour: a look, automatic correction, and colour balance for shadows,
midtones and highlights. Exposure and white balance sliders drive the camera itself, so they
appear for cameras that offer them: most USB cameras on every system. A Mac's built-in camera
keeps its automatic exposure and white balance, and the look and the colour balance still apply.

## Switching between sources

With two or more pictures connected, the strip under the preview has a button for each. Click a
source to show only that one, then click another to change to it. The first button brings back
your layout as you left it. This works before and during a recording, and the recording carries on.

Keys **1** to **4** pick a source and **0** brings the layout back. While one source is showing,
**Swap sources** (the two arrows) becomes **Next source** and goes through every connected source in turn. A source
that has lost its picture cannot be picked until it is back.

If a phone was hidden when the recording started, its picture can look soft for a moment the
first time you show it. This happens only on **Best** or **Match the recording**.

## Sound

Every microphone and the system audio get a fader on their own live meter, with a master
level for the mix. **Clean voice** takes the room noise off a microphone and evens out its
level.

**A microphone that is too quiet.** A microphone's fader goes up to +24 dB, and the system audio's does too. Three things help beyond that:

- **Auto level** (the gauge button) listens for about six seconds while you talk at your normal
  volume, then sets the level for you. It aims for a comfortable speaking loudness and stops short of
  anything getting close to full scale. If no one was heard, it says so and changes nothing. Moving the
  fader yourself cancels it.
- **Boost**, in the microphone's **More** menu, adds +10 or +20 dB before the fader, and the level
  badge shows the total. It is remembered per microphone, and Auto level uses it when +24 dB is not enough.
- **A limiter** at the end of the mix holds everything just under full scale, however much you add, so
  a loud moment is turned down rather than crackling.

Boosting also raises the room noise, so with +15 dB or more the strip offers to turn on **Clean voice**.

A small **sound** meter in the footer, beside the activity button, shows the level of the whole
mix from any tab, so you can see that sound is working without opening the mixer. It says *Off* when no
microphone or system audio is switched on.

**Monitoring** plays the mix to the headphones or speakers you choose, so you can hear
yourself as you record. Headphone level sets how loud that is without changing the
recording. You hear yourself as soon as possible, without Clean voice, which takes time to
work; the recording still gets it. Headphone delay makes what you hear later, by as much as
you like, and never moves the preview or the recording. Wired headphones are quickest,
because Bluetooth adds its own delay that no app can remove.

Choose an output that is not the one being recorded, or the two would echo. MiniVidCut says
so when they would.

## Room echo

If your speakers are playing something — a guest on a call, a video, the mix you are
monitoring — your microphone hears it too, a fraction of a second after the speakers did.
Recorded, it sounds like everything is said twice.

The **remove room echo** button on a microphone's strip in the mixer takes it back out.
MiniVidCut listens to what is being sent to your speakers, works out how that sound reaches
this particular microphone in this particular room, and subtracts it as you record. It
takes about a second to settle at the start and keeps up as you move about. Point at the
button to see how much it is removing.

Somebody talking at the microphone while the speakers are playing comes through whole: when
both are happening at once MiniVidCut stops adjusting and keeps what it has already learned,
rather than mistaking a person for an echo.

Headphones have no echo to remove, so leave it off for them. It is remembered per
microphone.

**Keep each sound on its own track**, in the recording settings, writes every microphone and
the system audio into the file separately, beside the finished mix, together with whatever
was played out while you were monitoring. Use it when you expect to fix somebody's level
afterwards. The mix is still the first track, so a player that shows only one shows the mix.
The file is larger, and to continue a recording you have to record the same sounds again.

## While it runs

- Press **M** to mark a good moment, or on Windows use Ctrl + Shift + F10 from any other app. Each mark
  opens afterwards as a ready-made clip.
- Ctrl + Shift + F9 stops the recording from any app and Ctrl + Shift + F10 marks a moment, on every system. In a Wayland session the desktop itself passes the keys on, may ask you to allow them the first time you open Record, and lets you choose others in its settings. A desktop without that feature, or a no, keeps the window in view so you can stop from it. The Mac keys are checked only by the build, not on a Mac.
- **Pause** holds the take; **Continue** after stopping carries on into the same file
  rather than starting a new one.
- **Cancel** ends the recording without saving it. MiniVidCut asks first, then deletes what was
  recorded and is ready to start again. If you were continuing an earlier recording, that one stays as it was.
- The bar at the bottom shows how the recording is going, with the folder it is saved in under it.
  Click the folder to change it, or to open it during a recording.
- The activity corner shows what the recording is costing: processor and memory, and the
  rate it is writing to disk. In a smaller window these are behind its button. Open it to see where each frame's time goes — capture,
  compose, sound, writing and preview — against the time one frame has at your frame rate.
  If a stage is slower than that, it is the one to look at.

MiniVidCut writes the take in short parts as it goes. If the power goes or the app stops,
open Record again and it offers to recover what was saved.

## Go live

Open the **Live** tab and choose **Add**. You can go live on a YouTube channel you connected, or
anywhere that gives you a stream URL and key. Add as many as you like; each has its own switch.

### On a YouTube channel

1. Choose **YouTube channel** and tick the channels to go live on. The first time, choose
   **Allow live** beside a channel. Your browser opens, and Google asks for permission once for
   each channel, because uploading does not include going live. Google has not approved
   this permission yet, so it may warn that it hasn't verified MiniVidCut.
2. Enter a title. The description is optional. Choose who can watch: **Public**, **Unlisted** or
   **Private**. Private is good for a test.
3. Choose **Go live**. MiniVidCut creates the stream on YouTube and starts sending. There is no key
   to copy. Viewers see it once YouTube has the video, usually after several seconds.

- While you are live, the arrow on the row opens the stream on YouTube.
- Use the pencil to change the title and details before the next stream. The same details are used
  again until you change them.
- **End stream** ends it on YouTube too, and the recording stays on your channel. If nothing was ever
  sent, the empty stream is removed.
- A connection that drops is retried for five minutes before the stream on YouTube is ended. If the
  app closes in the middle, it ends the stream the next time it opens.
- Live streaming must be turned on for the channel at youtube.com/features. YouTube requires a
  verified channel and an age of at least 16.
- This has been tested against a stand-in for YouTube, not yet on a real channel. Try a **Private**
  stream before one that matters.

### With a stream URL and key

Paste a streaming link: the server address with the stream key on
the end, such as `rtmps://a.rtmp.youtube.com/live2/your-key`. YouTube, Twitch, Facebook, Kick,
TikTok, X and any other RTMP or RTMPS service work the same way, and the row is named after the
service.

Services that take **SRT** or **RIST** work too. Paste `srt://host:9000?streamid=…&passphrase=…`
or `rist://host:8000`: the server and port, with any stream id or passphrase after a `?`. There is
no separate key, and what follows the `?` is kept in the system keyring like a stream key. Both are
sent as an MPEG-TS stream. SRT has been tried between two FFmpeg programs on one computer and carried picture and sound. RIST has
not been tried against a live server, so treat it as untested.

### While you stream

- **Go live** sends to every destination that is switched on. A switch flipped while live
  starts or stops that one destination at once and leaves the others alone.
- The stream shows what the studio shows. It runs with a take or without one: start and stop
  the recording whenever you like, and the stream carries on. Streaming without recording
  writes no file.
- The stream is 1080p at 30 fps and 6 Mbps, or 720p at 3 Mbps for a weak upload. Each
  destination is sent its own copy, so three destinations need about 18 Mbps of upload. The
  Live tab says what yours will need before you start.
- Each row says how it is doing: connecting, live with a timer, reconnecting, or what went
  wrong. A dropped connection is retried for five minutes. A key the service turns down is
  said once, without retrying.
- Stream keys are kept in Windows Credential Manager (the Keychain on macOS, the system keyring
  on Linux), shown only as their last four characters, and never written to a log or a take. A connected YouTube
  channel gets a new key for each stream, which is not saved.
- Recording at 4K while live is a lot for one computer. At 1080p both run without strain.

## Replace the background

Select a camera or a phone and open its **Background** tab.

- **Smart (AI)** finds the person with a small model that runs on your PC. The first time, you
  download a model (about 0.5 to 26 MB) and the engine that runs it (about 12 to 39 MB). Nothing is
  uploaded, and nothing is sent while you record.
- **Color key** removes a plain wall of one colour, such as a green screen, and needs no download.

Put yourself in front of a blur, a flat colour, a picture or a short video. Pictures and videos are
copied into MiniVidCut, so moving the originals later changes nothing. A video plays on a loop,
without sound.

**Models.** *Compare models* shows how each one does on a plain wall, a busy room and a slow
computer, and *Test on this PC* times them here. *Fast* is the lightest. *Balanced* is the
recommended one on most computers. *Steady* is the calmest picture. Steady is released under the
GPL-3.0, so it is an optional download from its authors and is never part of MiniVidCut or chosen
for you.

**For the cleanest edge.** Light the wall evenly, keep the camera still and lock its exposure
(the tab offers a button), and keep the person a little away from the wall. Turn on
*Show the cut-out outline* to see what the model sees.

**Slow computers.** In Automatic quality MiniVidCut lowers the model's size first, then how often
it looks, and tells you when the computer cannot keep up. The recording is never slowed down by
this. On Windows or Linux computers with an ARM processor the smart mode is not available yet; Color key still is. A Mac with an Intel processor needs macOS 13.4 for it.
Windows and macOS (Apple silicon) use the graphics hardware when it works. Linux uses the processor, and so does *Steady* on every system.

## Afterwards

The take lands in the folder shown at the bottom left, as one MP4 or MKV. It is named after
when it started, such as *Record 2026-12-24 14.30*. To call it something else, click the name at
the top before you record. A name you type is for one take, and the next one is dated again. Open it in Clips
to cut it, or find the marked moments already waiting as clips. Choose **Edit video** to open it in
Edits instead, on the timeline of a new edit with a marker at each moment.

## Improve voice

**Improve voice…** on the transport, once a take is saved, puts a recorded voice through the
sort of chain a studio would: the rumble under it taken out, the muddy part eased, presence
and air added only where they are missing, the "s" sounds held down, the loud and quiet
parts brought together, and the whole thing set to the loudness everything else here aims
at. What it does is chosen from the voice itself — a bright microphone is not made brighter
and a thin one is not thinned further.

- **Amount** runs from Natural to Polished. It moves the shaping and the squeezing
  together, and never the loudness, which lands where it says either way.
- **Standard** finishes at −14 LUFS, what social platforms play at, so a take that goes
  straight on through Clips is not levelled twice. **Podcast** finishes at −16, which is
  what spoken-word services play at. Neither ever goes above −1 dBTP.
- **Before and after** plays ten seconds each way so you can hear it rather than trust it.

It never touches your recording. It writes a new video beside it called
*<name> - Improved voice*, with the same picture and the polished sound, and makes a numbered
copy rather than replacing one that is already there. The sound does not move against the
picture: a click on a given moment comes out on that same moment.

If you kept each sound on its own track, the menu on a microphone offers **Improve voice for
saved take…** for that person alone, which is better than working on the mix — a chain set
up for a voice has no business deciding what to do about music or a guest's system audio.
