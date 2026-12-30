package main

import (
	"encoding/base64"
	"errors"
	"io"
	"runtime"
	"sync"
)

type terminalSession struct {
	io.ReadWriteCloser
	resize          func(cols, rows uint16) error
	stop            func()
	wait            func()
	assistantActive func() bool
	conversation    func(string) Conversation
	output          chan []byte
	done            chan struct{}
}

type terminalSessions struct {
	mu      sync.Mutex
	next    int
	closing bool
	open    map[int]*terminalSession
}

type TerminalOutput struct {
	Data            string `json:"data"`
	Exited          bool   `json:"exited"`
	AssistantActive bool   `json:"assistantActive"`
}

var windowsBuild uint32

func (a *App) TerminalWindowsBuild() uint32 { return windowsBuild }

func (a *App) TerminalAvailable() bool { return runtime.GOOS == "linux" || runtime.GOOS == "windows" }

func (a *App) StartTerminal(dir string, cols, rows uint16, resume string) (int, error) {
	sessions := &a.terminals
	sessions.mu.Lock()
	defer sessions.mu.Unlock()
	if sessions.closing {
		return 0, errors.New("MdGeek is closing")
	}
	session, err := startTerminal(dir, cols, rows, resume)
	if err != nil {
		return 0, err
	}
	if sessions.open == nil {
		sessions.open = make(map[int]*terminalSession)
	}
	sessions.next++
	sessions.open[sessions.next] = session
	go session.readOutput()
	go session.wait()
	return sessions.next, nil
}

func (session *terminalSession) readOutput() {
	defer close(session.output)
	buf := make([]byte, 8192)
	for {
		n, err := session.Read(buf)
		if n > 0 {
			select {
			case session.output <- append([]byte(nil), buf[:n]...):
			case <-session.done:
				return
			}
		}
		if err != nil {
			return
		}
	}
}

func (a *App) terminal(id int) *terminalSession {
	a.terminals.mu.Lock()
	defer a.terminals.mu.Unlock()
	return a.terminals.open[id]
}

// ReadTerminal drains a bounded queue. A shell producing output faster than the terminal can
// display it waits for room rather than filling memory or losing pieces of the output stream.
func (a *App) ReadTerminal(id int) TerminalOutput {
	session := a.terminal(id)
	if session == nil {
		return TerminalOutput{Exited: true}
	}
	var data []byte
	exited := false
drain:
	for range cap(session.output) {
		select {
		case chunk, ok := <-session.output:
			if !ok {
				exited = true
				break drain
			}
			data = append(data, chunk...)
		default:
			break drain
		}
	}
	return TerminalOutput{
		Data: base64.StdEncoding.EncodeToString(data), Exited: exited,
		AssistantActive: !exited && session.assistantActive(),
	}
}

func (a *App) WriteTerminal(id int, encoded string) error {
	session := a.terminal(id)
	if session == nil {
		return errors.New("terminal is closed")
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return err
	}
	_, err = session.Write(data)
	return err
}

func (a *App) ResizeTerminal(id int, cols, rows uint16) error {
	if session := a.terminal(id); session != nil {
		return session.resize(cols, rows)
	}
	return nil
}

func (a *App) CloseTerminal(id int) {
	a.terminals.mu.Lock()
	session := a.terminals.open[id]
	delete(a.terminals.open, id)
	a.terminals.mu.Unlock()
	if session != nil {
		session.shutdown()
	}
}

func (session *terminalSession) shutdown() {
	close(session.done)
	_ = session.Close()
	session.stop()
}

func (a *App) closeTerminals() {
	a.terminals.mu.Lock()
	a.terminals.closing = true
	sessions := a.terminals.open
	a.terminals.open = nil
	a.terminals.mu.Unlock()
	for _, session := range sessions {
		session.shutdown()
	}
}

type Conversation struct {
	Resume string `json:"resume"`
	Dir    string `json:"dir"`
}

func (a *App) TerminalConversation(id int, title string) Conversation {
	if session := a.terminal(id); session != nil && session.conversation != nil {
		return session.conversation(title)
	}
	return Conversation{}
}
