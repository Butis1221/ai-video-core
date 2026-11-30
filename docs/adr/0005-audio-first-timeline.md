# ADR 0005: Audio-first timeline, phrase-level captions

Status: accepted

Scenes are sized from the measured narration (ffprobe): `max(target, leadIn + voice + tail +
transitionOut)`. Narration is never cut or time-stretched to hit a duration; if it needs more time,
low-priority lines were already shortened by the planner budget, and otherwise the video gets
longer with a warning. Extra time is spread as visual hold.

Captions use the written text (not the normalised TTS text), split at punctuation into one-line
phrases, timed by character weight inside each measured clip. They are labelled `granularity:
"phrase"`: no word-level karaoke is claimed. Whisper is not needed for this.
