package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestDictation(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("PATH", home)
	a := NewApp()
	if err := a.StartDictation(); err == nil {
		t.Fatal("expected missing model error")
	}
	install := func(name, script string) {
		path := filepath.Join(home, name)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(script), 0700); err != nil {
			t.Fatal(err)
		}
	}
	install("parec", "#!/bin/sh\nprintf speech\ntouch_marker=ready\n: > \"$HOME/$touch_marker\"\nexec /bin/sleep 20\n")
	install(".local/share/mdgeek/whisper/venv/bin/python", "#!/bin/sh\n/bin/cat\n")
	install(".local/share/mdgeek/whisper/ggml-base.en.bin", "")
	if err := a.StartDictation(); err != nil {
		t.Fatal(err)
	}
	defer a.CancelDictation()
	if err := a.StartDictation(); err == nil {
		t.Fatal("second recording allowed")
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(filepath.Join(home, "ready")); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if text, err := a.FinishDictation(); err != nil || text != "speech" {
		t.Fatalf("got %q, %v", text, err)
	}
	if err := a.StartDictation(); err != nil {
		t.Fatal(err)
	}
	a.CancelDictation()
	if _, err := a.FinishDictation(); err == nil {
		t.Fatal("canceled recording transcribed")
	}
}

func TestLocalWhisper(t *testing.T) {
	if os.Getenv("MDGEEK_TEST_WHISPER") != "1" {
		t.Skip("requires local model and ffmpeg with flite")
	}
	// Supply synthesized speech in place of the microphone.
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "parec"), []byte(`#!/bin/sh
ffmpeg -loglevel error -f lavfi -i "flite=text='Please change the background color to blue.':voice=slt" -ar 16000 -f s16le -
`), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	a := NewApp()
	if err := a.StartDictation(); err != nil {
		t.Fatal(err)
	}
	defer a.CancelDictation()
	time.Sleep(time.Second)
	text, err := a.FinishDictation()
	if err != nil || !strings.Contains(strings.ToLower(text), "blue") {
		t.Fatalf("got %q, %v", text, err)
	}
	t.Log(text)
}

func TestMicrophonePeaks(t *testing.T) {
	var audio bytes.Buffer
	var peaks []int
	w := microphoneWriter{audio: &audio, report: func(peak int) { peaks = append(peaks, peak) }}
	raw := make([]byte, 4801)
	raw[1599] = 0x80 // Most negative sample across a split write.
	raw[1600], raw[1601] = 0x34, 0x12
	w.Write(raw[:1599])
	if len(peaks) != 0 {
		t.Fatal("reported an incomplete window")
	}
	w.Write(raw[1599:])
	if !slices.Equal(peaks, []int{32768, 0x1234, 0}) || !bytes.Equal(audio.Bytes(), raw) {
		t.Fatalf("peaks %v, preserved audio: %v", peaks, bytes.Equal(audio.Bytes(), raw))
	}
}
