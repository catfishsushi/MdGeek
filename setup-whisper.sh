#!/usr/bin/env bash
set -euo pipefail

for tool in uv curl parec sha256sum; do
    command -v "$tool" >/dev/null || { echo "Missing $tool (parec comes with pulseaudio-utils)." >&2; exit 1; }
done
dir="$HOME/.local/share/mdgeek/whisper"
mkdir -p "$dir"
if [[ ! -x "$dir/venv/bin/python" ]]; then
    uv venv --python /usr/bin/python3 "$dir/venv"
fi
uv pip install --python "$dir/venv/bin/python" --only-binary :all: pywhispercpp==1.5.3
model="$dir/ggml-base.en.bin"
sha=a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002
if ! echo "$sha  $model" | sha256sum --check --status; then
    temp=$(mktemp "$dir/base.XXXXXX")
    trap 'rm -f "$temp"' EXIT
    curl -fL --retry 2 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin?download=true' -o "$temp"
    echo "$sha  $temp" | sha256sum --check
    mv "$temp" "$model"
fi
"$dir/venv/bin/python" -I -c 'from pywhispercpp.model import Model'
echo "Local Whisper is ready in $dir"
