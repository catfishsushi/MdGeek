package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOllamaChat(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/redirect":
			http.Redirect(w, r, "/private", http.StatusTemporaryRedirect)
		case "/private":
			t.Error("page sent to redirect target")
		case "/missing":
			http.Error(w, "private page", 404)
		case "/api/chat":
			var req struct {
				Model    string
				Messages []struct{ Role, Content string }
				Stream   bool
			}
			if r.Method != "POST" || json.NewDecoder(r.Body).Decode(&req) != nil || req.Model != "test-model" || req.Stream || len(req.Messages) != 2 ||
				req.Messages[0].Role != "system" || req.Messages[0].Content != chatInstructions || req.Messages[1].Role != "user" || req.Messages[1].Content != "private page" {
				t.Error("incorrect Ollama request")
			}
			w.Write([]byte(`{"message":{"content":" answer "},"done":true}`))
		}
	}))
	defer server.Close()
	t.Setenv("MDGEEK_OLLAMA_MODEL", "other-model")
	answer, err := askOllama(t.Context(), server.URL+"/api/chat", "test-model", "private page")
	if err != nil || answer != "answer" {
		t.Fatalf("unexpected reply %q, %v", answer, err)
	}
	for _, path := range []string{"/redirect", "/missing"} {
		if _, err := askOllama(t.Context(), server.URL+path, "test-model", "private page"); err == nil || strings.Contains(err.Error(), "private page") {
			t.Errorf("unsafe response for %s: %v", path, err)
		}
	}
}

func TestOllamaModels(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/tags":
			w.Write([]byte(`{"models":[{"name":"llama3.2:latest"},{"name":"qwen3:14b"},{"name":""}]}`))
		case "/empty":
			w.Write([]byte(`{"models":[]}`))
		case "/redirect":
			http.Redirect(w, r, "/api/tags", http.StatusFound)
		default:
			w.Write([]byte("invalid"))
		}
	}))
	defer server.Close()
	for _, model := range []string{"", "llama3.2:latest"} {
		t.Setenv("MDGEEK_OLLAMA_MODEL", model)
		list, err := listOllamaModels(t.Context(), server.URL+"/api/tags")
		want := model
		if want == "" {
			want = "qwen3:14b"
		}
		if err != nil || list.Default != want || strings.Join(list.Names, ",") != "llama3.2:latest,qwen3:14b" {
			t.Fatalf("unexpected list %+v, %v", list, err)
		}
	}
	for _, path := range []string{"/empty", "/redirect", "/invalid"} {
		if _, err := listOllamaModels(t.Context(), server.URL+path); err == nil {
			t.Errorf("accepted %s", path)
		}
	}
}
