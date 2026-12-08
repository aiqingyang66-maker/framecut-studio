"""Run faster-whisper against an explicitly selected, local CTranslate2 model."""
import json
import sys
import wave
from pathlib import Path

import ctranslate2
import numpy as np
from faster_whisper import WhisperModel


def load_cuda_model(path):
    if ctranslate2.get_cuda_device_count() < 1:
        raise RuntimeError("未检测到受 CTranslate2 支持的 NVIDIA CUDA 显卡或驱动")
    supported = ctranslate2.get_supported_compute_types("cuda")
    compute_type = "float16" if "float16" in supported else "int8_float32"
    return WhisperModel(path, device="cuda", compute_type=compute_type, local_files_only=True)


def transcribe(model, audio):
    with wave.open(audio, "rb") as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
            raise ValueError("需要 16 kHz 单声道 PCM 音频")
        payload = wav.readframes(wav.getnframes())
    waveform = np.frombuffer(payload, dtype="<i2").astype(np.float32) / 32768
    duration = waveform.size / 16000
    segments, _ = model.transcribe(waveform, beam_size=5, vad_filter=False, word_timestamps=True)
    result = []
    for segment in segments:
        words = []
        for word in segment.words or []:
            start = max(0, word.start)
            end = min(duration, word.end)
            if end > start and word.word.strip():
                words.append({"start": start, "end": end, "text": word.word})
        start = max(0, min([segment.start] + [word["start"] for word in words]))
        end = min(duration, max([segment.end] + [word["end"] for word in words]))
        if end > start and segment.text.strip():
            result.append({"start": start, "end": end, "text": segment.text, "words": words})
    return result


if __name__ == "__main__":
    mode, path = sys.argv[1:3]
    model = load_cuda_model(path)
    if mode == "probe":
        segments, _ = model.transcribe(np.zeros(16000, np.float32), language="en", beam_size=1,
                                       vad_filter=False, word_timestamps=True)
        list(segments)
    else:
        lines = transcribe(model, sys.argv[3])
        Path("result.json").write_text(json.dumps(lines, allow_nan=False), encoding="utf-8")
