---
title: "Best open-source AI video editing software"
description: "MiniVidCut, Shotcut and Kdenlive put speech recognition to different uses. Here’s where each belongs in an editing room."
publishedAt: "2026-12-15"
category: "Buying guide"
cover: "/blog/open-source-ai-video-editors.png"
coverAlt: "Code brackets surrounding a play button"
---

Hand three editors a recording of a town hall meeting and you might get three perfectly reasonable requests. The reporter wants every mention of the new bus route. The archivist needs captions for all ninety minutes. The producer wants the speaker and the proposed route map visible together.

All three jobs can start with speech recognition. They call for different editors.

## Finding the quote in a long recording

[↗](https://github.com/ritechoice23/minividcut) **MiniVidCut** is our desktop app, licensed FSL-1.1-MIT for Windows, macOS and Linux. Its local clip finder uses the transcript to suggest passages. A useful request for the reporter would be “Find where the speaker explains which stops are being removed and when the change starts.”

Treat the results as leads. Go back to the source to check whether the speaker is describing a proposal or a decision. The distinction might be a single word just before the suggested start.

For a team that wants to inspect or adapt the clipping workflow, the application source is available. Keep track of the models you install separately, especially if you intend to distribute a customised build.

## Captioning the entire meeting

[↗](https://shotcut.org/blog/new-release-241029/) **Shotcut** integrates Whisper through whisper.cpp. Its Speech to Text command sits in the Subtitles panel. That location makes sense for an archivist whose deliverable is a recording people can follow from beginning to end.

Try a short section containing introductions before processing the whole meeting. Prepare a list of councillors’ names and local place names. The same station name may be misheard three different ways, so a single find-and-replace won’t catch everything.

## Cutting between the map and the room

[↗](https://docs.kdenlive.org/en/effects_and_filters/speech_to_text.html) **Kdenlive** supports both VOSK and Whisper. You can configure both and switch between them. That’s particularly useful when deciding what to install across a room full of different computers.

For the map sequence, put the map above the camera track. Bring it in just before the first street name and leave it up until the speaker finishes tracing the route. Play the sequence without sound. If a viewer can’t tell which road is changing, a tighter crop may help more than another line of text.

## What exactly is open source?

The editor, the speech engine and the downloaded model can each have their own terms. [↗](https://github.com/openai/whisper) **Whisper** is a speech recognition project you can also use independently. It won’t arrange the camera angles or decide which quote fairly represents the meeting.

For a shared workstation, keep a short setup record with the editor version, engine, model name and download location. Save a minute of cleared sample footage alongside it. When you update a machine, run that minute again and compare the names and timings before committing to a long export.
