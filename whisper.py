"""Transcribe 16 kHz mono PCM from stdin using the installed local model."""
import sys
from pathlib import Path

import numpy as np
from pywhispercpp.model import Model

path = Path(sys.argv[1]).resolve(strict=True)
audio = np.frombuffer(sys.stdin.buffer.read(), dtype="<i2").astype(np.float32) / 32768
if audio.size < 4800 or np.max(np.abs(audio)) < 0.003:
    sys.exit(0)

model = Model(str(path), language="en", n_threads=4, print_progress=False,
              print_realtime=False, suppress_nst=True)
print(" ".join(segment.text.strip() for segment in model.transcribe(audio)))
