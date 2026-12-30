package main

import (
	"bytes"
	"context"
	_ "embed"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed whisper.py
var whisperScript string

type dictationState struct {
	sync.Mutex
	current *recording
}

type recording struct {
	ctx           context.Context
	cancel        context.CancelFunc
	stop          context.CancelFunc
	done          chan error
	audio         bytes.Buffer
	python, model string
	finishing     bool
}

func (a *App) StartDictation() error {
	d := &a.dictation
	d.Lock()
	defer d.Unlock()
	if d.current != nil {
		return errors.New("Dictation is already running.")
	}
	if runtime.GOOS != "linux" {
		return errors.New("Dictation requires Linux.")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	dir := filepath.Join(home, ".local", "share", "mdgeek", "whisper")
	r := &recording{python: filepath.Join(dir, "venv/bin/python"), model: filepath.Join(dir, "ggml-base.en.bin"), done: make(chan error, 1)}
	for _, path := range []string{r.python, r.model} {
		if _, err := os.Stat(path); err != nil {
			return errors.New("Local Whisper is missing. Run bash setup-whisper.sh in the MdGeek folder.")
		}
	}
	r.ctx, r.cancel = context.WithCancel(context.Background())
	// Stop the microphone even if the desktop window stops responding.
	mic, stop := context.WithTimeout(r.ctx, 121*time.Second)
	r.stop = stop
	cmd := exec.CommandContext(mic, "parec", "--raw", "--format=s16le", "--channels=1", "--rate=16000", "--latency-msec=50", "--client-name=MdGeek")
	cmd.Stdout = &r.audio
	if err := cmd.Start(); err != nil {
		r.cancel()
		return errors.New("Cannot start parec. Install pulseaudio-utils.")
	}
	d.current = r
	go func() {
		err := cmd.Wait()
		if mic.Err() != nil {
			err = nil
		}
		r.done <- err
	}()
	return nil
}

func (a *App) CancelDictation() {
	d := &a.dictation
	d.Lock()
	defer d.Unlock()
	if d.current != nil {
		d.current.cancel()
		d.current = nil
	}
}

func (a *App) FinishDictation() (string, error) {
	d := &a.dictation
	d.Lock()
	r := d.current
	if r == nil || r.finishing {
		d.Unlock()
		return "", errors.New("No recording in progress.")
	}
	r.finishing = true
	d.Unlock()
	defer func() {
		r.cancel()
		d.Lock()
		if d.current == r {
			d.current = nil
		}
		d.Unlock()
	}()
	r.stop()
	if err := <-r.done; err != nil || r.audio.Len() == 0 {
		return "", errors.New("No microphone audio. Check the default input in Sound settings.")
	}
	return r.transcribe()
}

func (r *recording) transcribe() (string, error) {
	ctx, cancel := context.WithTimeout(r.ctx, 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, r.python, "-I", "-c", whisperScript, r.model)
	cmd.Stdin = &r.audio
	out, err := cmd.Output()
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err != nil {
		return "", errors.New("Local Whisper failed. Check the installation with bash setup-whisper.sh.")
	}
	text := strings.TrimSpace(string(out))
	if text == "" {
		return "", errors.New("No speech detected. Check your microphone and try again.")
	}
	return text, nil
}
