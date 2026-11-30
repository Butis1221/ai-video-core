"""VieNeu-TTS sidecar: reads a JSON batch {voice, items:[{id,text,out}]} and writes one WAV per item.

Run by the core through `uv run --with vieneu python scripts/vieneu_tts.py batch.json` so the model
loads once per job. Not exercised in CI (weights come from Hugging Face on first use).
"""
import json
import sys


def main() -> int:
    req = json.load(open(sys.argv[1], encoding="utf-8"))
    from vieneu import Vieneu  # imported late: heavy

    tts = Vieneu()
    voice = req.get("voice")
    for item in req["items"]:
        kwargs = {} if not voice or voice == "auto" else {"voice": voice}
        audio = tts.infer(item["text"], **kwargs)
        tts.save(audio, item["out"])
        print(json.dumps({"id": item["id"], "out": item["out"]}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
