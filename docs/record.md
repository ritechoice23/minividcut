---
title: Recording with MiniVidCut
---

# Record

Record your screen, your cameras and your microphones together, on your own PC, and get one
file you can edit straight away. Windows only for now.

Everything here happens on your computer. Nothing is uploaded, and no account is needed.

## What you can record

- Up to four pictures at once: cameras, single windows, or whole displays.
- Any number of microphones, plus the sound your computer is playing.
- Part of a screen, or part of a camera, instead of the whole thing.
- Landscape or portrait, up to 4K or 8K where your encoder and your sources allow it.

MiniVidCut hides its own window from display recordings. You can turn that off in the
recording settings.

## Arranging the picture

Six layouts cover the usual shapes, and **Arrange by hand** lets you drag and resize each
picture, round it into a circle, or send it behind another.

**Crop & position** is open under each source. Zoom in, then drag the picture inside its
tile to choose what is shown, or nudge it with the arrow keys. Hold Shift while dragging
to move it more finely. Every value beside a slider can be typed in exactly.

Each camera has its own colour: a look, automatic correction, exposure and white balance,
and colour balance for shadows, midtones and highlights.

## Sound

Every microphone and the system audio get a fader on their own live meter, with a master
level for the mix. **Clean voice** takes the room noise off a microphone and evens out its
level.

**Monitoring** plays the mix to the headphones or speakers you choose, so you can hear
yourself as you record. Headphone level sets how loud that is without changing the
recording. If what you hear arrives late — Bluetooth headphones usually do — the preview
waits to match it, and you can set the delay by ear to whatever your headphones need.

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

- Press **M** to mark a good moment, or Ctrl + Shift + F10 from any other app. Each mark
  opens afterwards as a ready-made clip.
- Ctrl + Shift + F9 stops the recording from any app.
- **Pause** holds the take; **Continue** after stopping carries on into the same file
  rather than starting a new one.
- The activity corner shows what the recording is costing: processor and memory, and the
  rate it is writing to disk. Open it to see where each frame's time goes — capture,
  compose, sound, writing and preview — against the time one frame has at your frame rate.
  If a stage is slower than that, it is the one to look at.

MiniVidCut writes the take in short parts as it goes. If the power goes or the app stops,
open Record again and it offers to recover what was saved.

## Afterwards

The take lands in the folder shown at the bottom left, as one MP4 or MKV. Open it in Clips
to cut it, or find the marked moments already waiting as clips.
